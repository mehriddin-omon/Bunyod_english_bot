import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import {
  MANGU_INVITE_TTL_SEC,
  ManguMatch,
  ManguMode,
  ManguOpponentKind,
  ManguStatus,
} from 'src/common/core/entitys/mangu-match.entity';
import { Lesson } from 'src/common/core/entitys/lesson.entity';
import { LessonProgress } from 'src/common/core/entitys/lesson-progress.entity';
import { User } from 'src/common/core/entitys/user.entity';
import { CreateManguMatchDto } from './dto/create-match.dto';
import { PushService } from '../push/push.service';

/**
 * MANGU — bellashuv tayyorlash qismi (2026-11).
 *
 * Hozircha o'yinning o'zi emas (savol-javob, ball) — faqat tayyorgarlik:
 *   - match yaratish (rejim, tur, mavzular, so'z soni)
 *   - raqibni tanlash (guruhdoshga chaqiriq / link / tasodifiy)
 *   - holatni kutish va qabul qilish
 *   - tayyorgarlik uchun manbalar (guruhdoshlar, ochiq darslar)
 *
 * O'yin logikasi (savol oqimi, ball, winner) keyingi iteratsiyada qo'shiladi.
 * Shunda `wordIds` to'ldiriladi va `status='in_progress' → 'finished'` bo'ladi.
 */
@Injectable()
export class ManguService implements OnModuleInit {
  /**
   * CPU (2026-12-06): ilova HAR faol o'quvchida `GET /mangu/invites` ni 4 s da so'raydi (eski versiyalar ham).
   * Bazaga har safar borilmasin — kimga so'rov kutib turgani xotirada: player2Id → tugash vaqti (ms).
   * Yozuv bo'lmasa javob darhol `[]`. Backend BITTA jarayonda (last-seen.ts kabi), restartda bazadan tiklanadi.
   */
  private readonly pendingInvites = new Map<string, number>();

  async onModuleInit() {
    try {
      const rows: Array<{ uid: string; createdAt: Date }> = await this.ds.query(
        `SELECT player2_id AS uid, created_at AS "createdAt" FROM mangu_matches
          WHERE status = 'waiting_opponent' AND player2_id IS NOT NULL
            AND created_at > now() - make_interval(secs => $1)`,
        [MANGU_INVITE_TTL_SEC],
      );
      for (const r of rows) this.markInvite(r.uid, new Date(r.createdAt).getTime());
    } catch {
      /* jadval hali yo'q bo'lsa — bo'sh xarita bilan ishlaydi */
    }
  }

  private markInvite(userId: string, createdAtMs = Date.now()) {
    const exp = createdAtMs + (MANGU_INVITE_TTL_SEC + 5) * 1000;
    if (exp > (this.pendingInvites.get(userId) ?? 0)) this.pendingInvites.set(userId, exp);
  }

  constructor(
    @InjectRepository(ManguMatch) private readonly matches: Repository<ManguMatch>,
    @InjectRepository(Lesson) private readonly lessons: Repository<Lesson>,
    @InjectRepository(LessonProgress) private readonly progress: Repository<LessonProgress>,
    private readonly ds: DataSource,
    private readonly push: PushService,
  ) {}

  /** POST /mangu/matches — bellashuv yaratish */
  async createMatch(userId: string, dto: CreateManguMatchDto): Promise<ReturnType<ManguService['matchToDto']>> {
    if (dto.mode !== ManguMode.vocab) {
      throw new BadRequestException("Hozircha faqat lug'at rejimi ochiq");
    }

    // Tanlangan darslar o'quvchiga ochiq bo'lishi SHART (progress bor demakdir)
    const openedLessonIds = await this.getOpenedLessonIds(userId, dto.lessonIds);
    if (openedLessonIds.length === 0) {
      throw new BadRequestException("Hech qaysi mavzu ochilmagan");
    }
    if (openedLessonIds.length !== dto.lessonIds.length) {
      throw new ForbiddenException("Tanlangan mavzulardan ba'zilari ochilmagan");
    }

    // Guruh — invite yoki tasodifiy raqib uchun kontekst (talaba qaysi guruhda)
    const groupId = await this.getPrimaryGroupId(userId);

    // Raqib tanlash
    let player2Id: string | null = null;
    let inviteCode: string | null = null;
    switch (dto.opponent.kind) {
      case ManguOpponentKind.invite: {
        if (!dto.opponent.userId) throw new BadRequestException("Guruhdosh tanlanmagan");
        if (dto.opponent.userId === userId) throw new BadRequestException("O'ziga chaqiriq yuborib bo'lmaydi");
        await this.assertSameGroup(userId, dto.opponent.userId, groupId);
        player2Id = dto.opponent.userId;
        break;
      }
      case ManguOpponentKind.link: {
        inviteCode = this.generateCode();
        break;
      }
      case ManguOpponentKind.random: {
        // Navbatga tushadi — keyingi iteratsiyada background worker tutib oladi.
        // Hozircha oddiygina `waiting_opponent` da qoladi.
        break;
      }
    }

    const match = this.matches.create({
      mode: dto.mode,
      types: dto.types,
      lessonIds: dto.lessonIds,
      wordCount: dto.wordCount,
      wordIds: [], // o'yin boshlanganda to'ldiriladi
      player1Id: userId,
      player2Id,
      opponentKind: dto.opponent.kind,
      groupId,
      inviteCode,
      status: ManguStatus.waiting_opponent,
    });
    // Avvalgi javobsiz so'rovlari bekor qilinadi — bir vaqtda bitta so'rov
    await this.ds.query(
      `UPDATE mangu_matches SET status = 'canceled', finished_at = now()
        WHERE player1_id = $1 AND status = 'waiting_opponent'`,
      [userId],
    );
    const saved = await this.matches.save(match);
    if (saved.opponentKind === ManguOpponentKind.invite && saved.player2Id) {
      this.markInvite(saved.player2Id);
      void this.pushInvite(saved, userId);
    }
    return this.getMatch(userId, saved.id);
  }

  /** GET /mangu/invites — menga yuborilgan, hali qabul qilinmagan chaqiriqlar */
  async getInvites(userId: string) {
    const exp = this.pendingInvites.get(userId);
    if (!exp) return [];
    if (exp < Date.now()) {
      this.pendingInvites.delete(userId);
      return [];
    }
    const rows: Array<{
      id: string;
      createdAt: Date;
      wordCount: number;
      mode: string;
      types: string[];
      lessons: Array<{ id: string; orderIndex: number | null; title: string | null }>;
      fromId: string;
      fromName: string;
      fromAvatar: string | null;
      fromCoins: number;
    }> = await this.ds.query(
      `SELECT m.id, m.created_at AS "createdAt", m.word_count AS "wordCount", m.mode, m.types,
              -- Chaqiruvchi tanlagan darslar — qabul qiluvchi nima bo'yicha bellashishini ko'rsin
              COALESCE((
                SELECT json_agg(json_build_object('id', l.id, 'orderIndex', l.order_index, 'title', l.lesson_name)
                                ORDER BY l.order_index NULLS LAST)
                  FROM lessons l
                 WHERE l.id::text IN (SELECT jsonb_array_elements_text(m.lesson_ids))
              ), '[]'::json) AS lessons,
              u.id AS "fromId",
              CONCAT_WS(' ', u.first_name, u.last_name) AS "fromName",
              u.avatar_url AS "fromAvatar",
              COALESCE(g.xp_total, 0)::int AS "fromCoins"
         FROM mangu_matches m
         JOIN users u ON u.id = m.player1_id
         LEFT JOIN user_gamification g ON g.user_id = u.id
        WHERE m.player2_id = $1 AND m.status = 'waiting_opponent'
          AND m.created_at > now() - make_interval(secs => $2)
        ORDER BY m.created_at DESC`,
      [userId, MANGU_INVITE_TTL_SEC],
    );
    if (rows.length === 0) this.pendingInvites.delete(userId); // rad etilgan / qabul qilingan / bekor
    return rows.map((r) => ({
      ...r,
      expiresAt: new Date(new Date(r.createdAt).getTime() + MANGU_INVITE_TTL_SEC * 1000).toISOString(),
    }));
  }

  /** GET /mangu/matches/:id — holatni so'rash (polling) */
  async getMatch(userId: string, id: string) {
    const m = await this.matches.findOne({ where: { id } });
    if (!m) throw new NotFoundException();
    if (m.player1Id !== userId && m.player2Id !== userId) {
      throw new ForbiddenException();
    }
    await this.expireIfStale(m);
    const names: Array<{ id: string; name: string; avatarUrl: string | null }> = await this.ds.query(
      `SELECT id, CONCAT_WS(' ', first_name, last_name) AS name, avatar_url AS "avatarUrl"
         FROM users WHERE id = ANY($1::uuid[])`,
      [[m.player1Id, m.player2Id].filter(Boolean)],
    );
    const by = new Map(names.map((n) => [n.id, n]));
    return {
      ...this.matchToDto(m, userId),
      player1Name: by.get(m.player1Id)?.name ?? null,
      player1Avatar: by.get(m.player1Id)?.avatarUrl ?? null,
      player2Name: m.player2Id ? (by.get(m.player2Id)?.name ?? null) : null,
      player2Avatar: m.player2Id ? (by.get(m.player2Id)?.avatarUrl ?? null) : null,
    };
  }

  /** POST /mangu/matches/:id/decline — raqib so'rovni rad etadi */
  async declineInvite(userId: string, id: string) {
    const m = await this.matches.findOne({ where: { id } });
    if (!m) throw new NotFoundException();
    if (m.player2Id !== userId) throw new ForbiddenException("Chaqiriq boshqa o'quvchiga");
    if (m.status === ManguStatus.waiting_opponent) {
      m.status = ManguStatus.declined;
      m.finishedAt = new Date();
      await this.matches.save(m);
    }
    return this.matchToDto(m, userId);
  }

  /** POST /mangu/matches/:id/accept — guruhdosh chaqiriqni qabul qiladi */
  async acceptInvite(userId: string, id: string) {
    const m = await this.matches.findOne({ where: { id } });
    if (!m) throw new NotFoundException();
    if (await this.expireIfStale(m, 5)) {
      throw new BadRequestException("So'rov muddati tugadi");
    }
    if (m.status !== ManguStatus.waiting_opponent) {
      throw new BadRequestException("Chaqiriq allaqachon tugagan");
    }
    if (m.player2Id && m.player2Id !== userId) {
      throw new ForbiddenException("Chaqiriq boshqa o'quvchiga");
    }
    if (m.player1Id === userId) {
      throw new BadRequestException("O'zining chaqiriqini qabul qilib bo'lmaydi");
    }
    m.player2Id = userId;
    m.status = ManguStatus.accepted;
    const saved = await this.matches.save(m);
    return this.matchToDto(saved, userId);
  }

  /** POST /mangu/matches/by-code — taklif link orqali kirish */
  async acceptByCode(userId: string, code: string) {
    const m = await this.matches.findOne({ where: { inviteCode: code } });
    if (!m) throw new NotFoundException("Taklif topilmadi");
    if (m.status !== ManguStatus.waiting_opponent) {
      throw new BadRequestException("Taklif allaqachon ishlatilgan");
    }
    if (m.player1Id === userId) throw new BadRequestException("O'zingiz yaratgan bellashuv");
    m.player2Id = userId;
    m.status = ManguStatus.accepted;
    const saved = await this.matches.save(m);
    return this.matchToDto(saved, userId);
  }

  /** POST /mangu/matches/:id/cancel — bekor qilish (yaratuvchi yoki raqib) */
  async cancelMatch(userId: string, id: string) {
    const m = await this.matches.findOne({ where: { id } });
    if (!m) throw new NotFoundException();
    if (m.player1Id !== userId && m.player2Id !== userId) throw new ForbiddenException();
    if (
      m.status !== ManguStatus.waiting_opponent &&
      m.status !== ManguStatus.accepted &&
      m.status !== ManguStatus.in_progress
    ) {
      return this.matchToDto(m, userId);
    }
    m.status = ManguStatus.canceled;
    m.finishedAt = new Date();
    const saved = await this.matches.save(m);
    return this.matchToDto(saved, userId);
  }

  /** GET /mangu/groupmates — bellashsa bo'ladigan guruhdoshlar ro'yxati */
  async getGroupmates(userId: string) {
    const groupId = await this.getPrimaryGroupId(userId);
    if (!groupId) return { groupId: null, groupName: null, mates: [] };

    const rows: Array<{
      id: string;
      firstName: string;
      lastName: string | null;
      avatarUrl: string | null;
      coins: number;
      lastSeenAt: Date | null;
      groupName: string;
    }> = await this.ds.query(
      `SELECT u.id, u.first_name AS "firstName", u.last_name AS "lastName",
              u.avatar_url AS "avatarUrl",
              COALESCE(g.xp_total, 0)::int AS coins,
              u.last_seen_at AS "lastSeenAt",
              gr.name AS "groupName"
         FROM group_members gm
         JOIN users u ON u.id = gm.user_id
         JOIN groups gr ON gr.id = gm.group_id
         LEFT JOIN user_gamification g ON g.user_id = u.id
        WHERE gm.group_id = $1 AND u.id <> $2
          AND u.is_active = true AND u.is_guest = false AND u.role = 'student'
        ORDER BY coins DESC`,
      [groupId, userId],
    );

    const groupName = rows[0]?.groupName ?? null;
    const fiveMinAgo = Date.now() - 5 * 60 * 1000;
    const mates = rows.map((r) => ({
      id: r.id,
      name: [r.firstName, r.lastName].filter(Boolean).join(' '),
      avatarUrl: r.avatarUrl,
      coins: r.coins,
      online: !!r.lastSeenAt && new Date(r.lastSeenAt).getTime() > fiveMinAgo,
    }));
    // Onlaynlar tepada (ichida — coin bo'yicha, SQL tartibi saqlanadi)
    mates.sort((a, b) => Number(b.online) - Number(a.online));
    return { groupId, groupName, mates };
  }

  /**
   * GET /mangu/vocab-sources — o'quvchiga ochiq va lug'ati bor darslar
   * ro'yxati (Mangu lug'at mavzularini tanlash uchun). Tartib: dars raqami.
   */
  async getVocabSources(userId: string) {
    const rows: Array<{ id: string; lessonNumber: string | null; title: string | null; words: number }> = await this.ds.query(
      `SELECT l.id, l.order_index AS "orderIndex", l.lesson_name AS title,
              (SELECT COUNT(*)::int FROM vocabularys v WHERE v.lesson_id = l.id) AS words
         FROM lessons l
         JOIN lesson_progress lp ON lp.lesson_id = l.id AND lp.user_id = $1
        ORDER BY l.unit_id NULLS LAST, l.order_index NULLS LAST`,
      [userId],
    );
    return rows.filter((r) => r.words > 0);
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  private matchToDto(m: ManguMatch, viewerId: string) {
    return {
      id: m.id,
      mode: m.mode,
      types: m.types,
      lessonIds: m.lessonIds,
      wordCount: m.wordCount,
      status: m.status,
      opponentKind: m.opponentKind,
      inviteCode: m.player1Id === viewerId ? m.inviteCode : null,
      player1Id: m.player1Id,
      player2Id: m.player2Id,
      player1Score: m.player1Score,
      player2Score: m.player2Score,
      winnerId: m.winnerId,
      createdAt: m.createdAt,
      startedAt: m.startedAt,
      finishedAt: m.finishedAt,
    };
  }

  /**
   * Guruhdoshga so'rov `MANGU_INVITE_TTL_SEC` dan keyin o'zi `expired` bo'ladi
   * (alohida cron yo'q — holat so'ralganda tekshiriladi). `graceSec` — qabul uchun tarmoq zaxirasi.
   */
  private async expireIfStale(m: ManguMatch, graceSec = 0): Promise<boolean> {
    if (m.status !== ManguStatus.waiting_opponent || m.opponentKind !== ManguOpponentKind.invite) return false;
    const age = (Date.now() - new Date(m.createdAt).getTime()) / 1000;
    if (age <= MANGU_INVITE_TTL_SEC + graceSec) return false;
    m.status = ManguStatus.expired;
    m.finishedAt = new Date();
    await this.matches.save(m);
    return true;
  }

  /** Ilova yopiq bo'lsa ham so'rov yetsin — push (ro'yxatga yozilmaydi, 30 s yashaydi) */
  private async pushInvite(m: ManguMatch, fromId: string) {
    try {
      const r: Array<{ name: string }> = await this.ds.query(
        `SELECT CONCAT_WS(' ', first_name, last_name) AS name FROM users WHERE id = $1`,
        [fromId],
      );
      const name = r[0]?.name || 'Guruhdoshingiz';
      const ls: Array<{ n: number | null }> = m.lessonIds.length
        ? await this.ds.query(
            `SELECT order_index AS n FROM lessons WHERE id = ANY($1::uuid[]) ORDER BY order_index NULLS LAST`,
            [m.lessonIds],
          )
        : [];
      const lessonsLabel = ls.length > 3 ? `${ls.length} ta dars` : ls.map((x) => `L${x.n ?? '?'}`).join(', ');
      const typeNames: Record<string, string> = { test: 'Test', write: 'Yozish', listen: 'Eshitish' };
      const typesLabel = (m.types ?? []).map((t) => typeNames[t] ?? t).join(' + ');
      const details = [`${m.wordCount} so'z`, typesLabel, lessonsLabel].filter(Boolean).join(' · ');
      await this.push.send([
        {
          userId: m.player2Id!,
          title: `${name} sizni Mangu'ga chaqirdi`,
          body: `${details} — ${MANGU_INVITE_TTL_SEC} s ichida javob bering`,
          channelId: 'default',
          data: { type: 'mangu_invite', matchId: m.id, action: { type: 'mangu', id: m.id } },
        },
      ]);
    } catch {
      /* push yetmasa ham ilova ichidagi banner (so'rov tekshiruvi) ishlaydi */
    }
  }

  private generateCode(): string {
    // 6 belgili taqdimiy kod (ambiguous belgilarsiz: O, 0, I, 1)
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const buf = randomBytes(6);
    let out = '';
    for (let i = 0; i < 6; i++) out += alphabet[buf[i] % alphabet.length];
    return out;
  }

  private async getPrimaryGroupId(userId: string): Promise<string | null> {
    const r: Array<{ group_id: string }> = await this.ds.query(
      `SELECT gm.group_id FROM group_members gm
         JOIN groups g ON g.id = gm.group_id
        WHERE gm.user_id = $1 AND g.status = 'active'
        LIMIT 1`,
      [userId],
    );
    return r[0]?.group_id ?? null;
  }

  private async assertSameGroup(a: string, b: string, groupId: string | null) {
    if (!groupId) throw new BadRequestException("Guruhga qo'shilmagansiz");
    const r: Array<{ ok: boolean }> = await this.ds.query(
      `SELECT EXISTS (SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2) AS ok`,
      [groupId, b],
    );
    if (!r[0]?.ok) throw new ForbiddenException("Guruhdosh emas");
  }

  private async getOpenedLessonIds(userId: string, ids: string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const r: Array<{ lesson_id: string }> = await this.ds.query(
      `SELECT lesson_id FROM lesson_progress
        WHERE user_id = $1 AND lesson_id = ANY($2::uuid[])`,
      [userId, ids],
    );
    return r.map((x) => x.lesson_id);
  }
}
