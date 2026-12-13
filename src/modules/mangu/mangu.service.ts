import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import {
  MANGU_INVITE_TTL_SEC,
  ManguMatch,
  ManguMode,
  ManguOpponentKind,
  ManguStatus,
} from 'src/common/core/entitys/mangu-match.entity';
import {
  ManguParticipant,
  ManguParticipantStatus as PS,
} from 'src/common/core/entitys/mangu-participant.entity';
import { Lesson } from 'src/common/core/entitys/lesson.entity';
import { LessonProgress } from 'src/common/core/entitys/lesson-progress.entity';
import { CreateManguMatchDto } from './dto/create-match.dto';
import { PushService } from '../push/push.service';
import { LessonGatingService } from 'src/common/services/lesson-gating.service';
import { MANGU_INVITE_EVENT, ManguGameService } from './mangu-game.service';

/** Bitta bellashuvga eng ko'pi bilan shuncha raqib chaqiriladi */
const MAX_OPPONENTS = 60;

/** `UPDATE` natijasi (TypeORM postgres: `[rows, rowCount]`) → o'zgargan qatorlar soni */
function affectedOf(res: unknown): number {
  if (Array.isArray(res) && typeof res[1] === 'number') return res[1];
  if (Array.isArray(res)) return res.length;
  return 0;
}

/**
 * MANGU — bellashuvga tayyorgarlik (2026-11; 3.0 — guruh bellashuvi, 2026-12-12).
 *
 *   - chaqiruv: bitta, bir nechta yoki butun guruh (`opponentIds`); har biriga push + socket
 *   - kutish xonasi: kim qabul qildi / rad etdi; hamma javob bersa yoki 30 s o'tsa o'yin boshlanadi
 *     (chaqiruvchi «Hozir boshlash» bilan oldinroq boshlashi mumkin)
 *   - manbalar: guruhdoshlar, yetib kelgan darslar
 *
 * O'yinning o'zi (savollar, javob, o'rin) — `ManguGameService`.
 * Eski ilova (1×1, `opponent: {kind:'invite', userId}`) ham shu oqimda ishlaydi.
 */
@Injectable()
export class ManguService implements OnModuleInit {
  /**
   * CPU (2026-12-06): ilova HAR faol o'quvchida `GET /mangu/invites` ni so'raydi (eski versiyalar ham).
   * Bazaga har safar borilmasin — kimga so'rov kutib turgani xotirada: userId → tugash vaqti (ms).
   * Yozuv bo'lmasa javob darhol `[]`. Backend BITTA jarayonda (last-seen.ts kabi), restartda bazadan tiklanadi.
   */
  private readonly pendingInvites = new Map<string, number>();

  constructor(
    @InjectRepository(ManguMatch) private readonly matches: Repository<ManguMatch>,
    @InjectRepository(ManguParticipant) private readonly parts: Repository<ManguParticipant>,
    @InjectRepository(Lesson) private readonly lessons: Repository<Lesson>,
    @InjectRepository(LessonProgress) private readonly progress: Repository<LessonProgress>,
    private readonly ds: DataSource,
    private readonly push: PushService,
    private readonly lessonGating: LessonGatingService,
    private readonly game: ManguGameService,
  ) {}

  async onModuleInit() {
    try {
      const rows: Array<{ uid: string; createdAt: Date; matchId: string }> = await this.ds.query(
        `SELECT p.user_id AS uid, m.created_at AS "createdAt", m.id AS "matchId"
           FROM mangu_participants p
           JOIN mangu_matches m ON m.id = p.match_id
          WHERE m.status = 'waiting_opponent' AND p.status = 'invited'
            AND m.created_at > now() - make_interval(secs => $1)`,
        [MANGU_INVITE_TTL_SEC],
      );
      for (const r of rows) this.markInvite(r.uid, new Date(r.createdAt).getTime());
      // Restartdan oldin ochilgan kutish xonalari ham o'z vaqtida yopilsin
      const open = await this.matches.find({ where: { status: ManguStatus.waiting_opponent } });
      for (const m of open) this.game.scheduleLobby(m);
    } catch {
      /* jadval hali yo'q bo'lsa — bo'sh xarita bilan ishlaydi */
    }
  }

  private markInvite(userId: string, createdAtMs = Date.now()) {
    const exp = createdAtMs + (MANGU_INVITE_TTL_SEC + 5) * 1000;
    if (exp > (this.pendingInvites.get(userId) ?? 0)) this.pendingInvites.set(userId, exp);
  }

  /** POST /mangu/matches — bellashuv yaratish va chaqiruv yuborish */
  async createMatch(userId: string, dto: CreateManguMatchDto) {
    if (dto.mode !== ManguMode.vocab) {
      throw new BadRequestException("Hozircha faqat lug'at rejimi ochiq");
    }

    // Tanlangan darslar o'quvchiga ochiq (yetib kelgan) bo'lishi SHART
    const openedLessonIds = await this.getOpenedLessonIds(userId, dto.lessonIds);
    if (openedLessonIds.length === 0) {
      throw new BadRequestException('Hech qaysi mavzu ochilmagan');
    }
    if (openedLessonIds.length !== dto.lessonIds.length) {
      throw new ForbiddenException("Tanlangan mavzulardan ba'zilari ochilmagan");
    }

    // Raqiblar: yangi ilova — `opponentIds`, eski — `opponent.userId`
    let ids = dto.opponentIds ?? [];
    if (!ids.length && dto.opponent) {
      if (dto.opponent.kind !== ManguOpponentKind.invite) {
        throw new BadRequestException('Faqat guruhdoshni chaqirish mumkin');
      }
      if (dto.opponent.userId) ids = [dto.opponent.userId];
    }
    ids = [...new Set(ids)].filter((id) => id !== userId);
    if (!ids.length) throw new BadRequestException('Guruhdosh tanlanmagan');
    if (ids.length > MAX_OPPONENTS) throw new BadRequestException('Juda ko\'p raqib tanlangan');

    const groupId = await this.getPrimaryGroupId(userId);
    await this.assertSameGroup(ids, groupId);

    // Avvalgi javobsiz chaqiruvlari bekor — bir vaqtda bitta kutish xonasi
    const stale: Array<{ id: string }> = await this.ds.query(
      `SELECT id FROM mangu_matches WHERE player1_id = $1 AND status = 'waiting_opponent'`,
      [userId],
    );
    if (stale.length) {
      await this.ds.query(
        `UPDATE mangu_matches SET status = 'canceled', finished_at = now()
          WHERE id = ANY($1::uuid[]) AND status = 'waiting_opponent'`,
        [stale.map((s) => s.id)],
      );
      for (const s of stale) void this.notifyLobby(s.id);
    }

    const saved = await this.matches.save(
      this.matches.create({
        mode: dto.mode,
        types: dto.types,
        lessonIds: dto.lessonIds,
        wordCount: dto.wordCount,
        wordIds: [], // o'yin boshlanganda to'ldiriladi
        player1Id: userId,
        // Eski ilova raqib ismini player2 dan o'qiydi — 1×1 da to'ldiriladi
        player2Id: ids.length === 1 ? ids[0] : null,
        opponentKind: ManguOpponentKind.invite,
        groupId,
        inviteCode: null,
        status: ManguStatus.waiting_opponent,
      }),
    );
    await this.parts.insert([
      { matchId: saved.id, userId, isHost: true, status: PS.accepted },
      ...ids.map((id) => ({ matchId: saved.id, userId: id, isHost: false, status: PS.invited })),
    ]);

    for (const id of ids) this.markInvite(id);
    this.game.scheduleLobby(saved);
    this.game.emit(ids, { matchId: saved.id }, MANGU_INVITE_EVENT);
    void this.pushInvite(saved, userId, ids);
    return this.getMatch(userId, saved.id);
  }

  /** GET /mangu/invites — menga yuborilgan, hali javob berilmagan chaqiriqlar */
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
      playerCount: number;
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
              COALESCE(g.xp_total, 0)::int AS "fromCoins",
              (SELECT COUNT(*)::int FROM mangu_participants x
                WHERE x.match_id = m.id AND x.status IN ('invited', 'accepted')) AS "playerCount"
         FROM mangu_participants p
         JOIN mangu_matches m ON m.id = p.match_id
         JOIN users u ON u.id = m.player1_id
         LEFT JOIN user_gamification g ON g.user_id = u.id
        WHERE p.user_id = $1 AND p.status = 'invited' AND m.status = 'waiting_opponent'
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

  /** GET /mangu/matches/:id — kutish xonasi holati */
  async getMatch(userId: string, id: string) {
    let m = await this.matches.findOne({ where: { id } });
    if (!m) throw new NotFoundException();
    let people = await this.loadPeople(id);
    if (!people.some((p) => p.userId === userId) && m.player1Id !== userId && m.player2Id !== userId) {
      throw new ForbiddenException();
    }
    if (await this.game.settle(m)) {
      m = (await this.matches.findOne({ where: { id } }))!;
      people = await this.loadPeople(id);
    }
    const by = new Map(people.map((p) => [p.userId, p]));
    // Kutish xonasidagi chiplar uchun («1–4-darslar»)
    const lessons: Array<{ id: string; orderIndex: number | null; title: string | null }> = await this.ds.query(
      `SELECT l.id, l.order_index AS "orderIndex", l.lesson_name AS title
         FROM lessons l
        WHERE l.id::text IN (SELECT jsonb_array_elements_text($1::jsonb))
        ORDER BY l.order_index NULLS LAST`,
      [JSON.stringify(m.lessonIds ?? [])],
    );
    // Eski ilova uchun player2 — 1×1 raqibi yoki birinchi qabul qilgan
    const p2Id = m.player2Id ?? people.find((p) => !p.isHost && p.status === PS.accepted)?.userId ?? null;
    return {
      ...this.matchToDto(m, userId),
      player1Name: by.get(m.player1Id)?.name ?? null,
      player1Avatar: by.get(m.player1Id)?.avatarUrl ?? null,
      player2Name: p2Id ? (by.get(p2Id)?.name ?? null) : null,
      player2Avatar: p2Id ? (by.get(p2Id)?.avatarUrl ?? null) : null,
      // 3.0 — kutish xonasidagi hamma
      participants: people,
      lessons,
      lobbyClosesAt: new Date(new Date(m.createdAt).getTime() + MANGU_INVITE_TTL_SEC * 1000).toISOString(),
    };
  }

  /** POST /mangu/matches/:id/decline — chaqiriqni rad etish */
  async declineInvite(userId: string, id: string) {
    const m = await this.matches.findOne({ where: { id } });
    if (!m) throw new NotFoundException();
    const me = await this.parts.findOne({ where: { matchId: id, userId } });
    if (!me || me.isHost) throw new ForbiddenException("Chaqiriq boshqa o'quvchiga");
    if (m.status === ManguStatus.waiting_opponent && me.status === PS.invited) {
      await this.parts.update({ id: me.id, status: PS.invited }, { status: PS.declined });
      await this.afterLobbyChange(m);
    }
    const fresh = (await this.matches.findOne({ where: { id } }))!;
    return this.matchToDto(fresh, userId);
  }

  /** POST /mangu/matches/:id/accept — chaqiriqni qabul qilish */
  async acceptInvite(userId: string, id: string) {
    const m = await this.matches.findOne({ where: { id } });
    if (!m) throw new NotFoundException();
    const me = await this.parts.findOne({ where: { matchId: id, userId } });
    if (!me) throw new ForbiddenException("Chaqiriq boshqa o'quvchiga");
    if (me.isHost) throw new BadRequestException("O'zining chaqiriqini qabul qilib bo'lmaydi");
    if (await this.game.settle(m)) throw new BadRequestException("So'rov muddati tugadi");
    if (m.status !== ManguStatus.waiting_opponent || me.status !== PS.invited) {
      if (me.status === PS.accepted) return this.matchToDto(m, userId); // ikki marta bosildi
      throw new BadRequestException('Chaqiriq allaqachon tugagan');
    }
    const res = await this.ds.query(
      `UPDATE mangu_participants SET status = 'accepted', updated_at = now()
        WHERE id = $1 AND status = 'invited'`,
      [me.id],
    );
    if (affectedOf(res)) await this.afterLobbyChange(m);
    const fresh = (await this.matches.findOne({ where: { id } }))!;
    return this.matchToDto(fresh, userId);
  }

  /** POST /mangu/matches/:id/begin — chaqiruvchi «Hozir boshlash» (kamida 1 kishi qabul qilgan) */
  async beginNow(userId: string, id: string) {
    const m = await this.matches.findOne({ where: { id } });
    if (!m) throw new NotFoundException();
    if (m.player1Id !== userId) throw new ForbiddenException('Faqat chaqiruvchi boshlay oladi');
    if (m.status === ManguStatus.waiting_opponent) {
      const ready = await this.parts.count({ where: { matchId: id, status: PS.accepted, isHost: false } });
      if (!ready) throw new BadRequestException('Hali hech kim qabul qilmadi');
      await this.game.begin(m);
    }
    return this.getMatch(userId, id);
  }

  /** POST /mangu/matches/by-code — taklif link (eski; ilovada hozir yo'q) */
  async acceptByCode(userId: string, code: string) {
    const m = await this.matches.findOne({ where: { inviteCode: code } });
    if (!m) throw new NotFoundException('Taklif topilmadi');
    if (m.status !== ManguStatus.waiting_opponent) {
      throw new BadRequestException('Taklif allaqachon ishlatilgan');
    }
    if (m.player1Id === userId) throw new BadRequestException("O'zingiz yaratgan bellashuv");
    await this.ds.query(
      `INSERT INTO mangu_participants (match_id, user_id, is_host, status)
       VALUES ($1, $2, false, 'accepted')
       ON CONFLICT (match_id, user_id) DO UPDATE SET status = 'accepted', updated_at = now()`,
      [m.id, userId],
    );
    await this.afterLobbyChange(m);
    const fresh = (await this.matches.findOne({ where: { id: m.id } }))!;
    return this.matchToDto(fresh, userId);
  }

  /**
   * POST /mangu/matches/:id/cancel —
   *   chaqiruvchi kutish xonasida → hammasi bekor;
   *   raqib kutish xonasida → o'zi chiqadi;
   *   o'yin paytida → o'yinchi chiqadi (bali saqlanadi, qolganlar davom etadi).
   */
  async cancelMatch(userId: string, id: string) {
    const m = await this.matches.findOne({ where: { id } });
    if (!m) throw new NotFoundException();
    const me = await this.parts.findOne({ where: { matchId: id, userId } });
    if (!me && m.player1Id !== userId && m.player2Id !== userId) throw new ForbiddenException();

    if (m.status === ManguStatus.waiting_opponent || m.status === ManguStatus.accepted) {
      if (m.player1Id === userId) {
        const r = await this.matches
          .createQueryBuilder()
          .update(ManguMatch)
          .set({ status: ManguStatus.canceled, finishedAt: () => 'NOW()' })
          .where('id = :id AND status IN (:...st)', {
            id,
            st: [ManguStatus.waiting_opponent, ManguStatus.accepted],
          })
          .execute();
        if (r.affected) await this.notifyLobby(id);
      } else if (me) {
        await this.parts.update(
          { id: me.id },
          { status: me.status === PS.invited ? PS.declined : PS.left },
        );
        await this.afterLobbyChange(m);
      }
    } else if (m.status === ManguStatus.in_progress) {
      await this.game.leave(userId, m);
    }
    const fresh = (await this.matches.findOne({ where: { id } }))!;
    return this.matchToDto(fresh, userId);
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
   * GET /mangu/vocab-sources — o'quvchi YETIB KELGAN darslar (tugatilganlar + joriy dars),
   * ilovadagi qulf bilan bir xil qoida (`LessonGatingService`). Ilgari `lesson_progress`
   * yozuvi bor har qanday dars chiqardi — boshqa bo'limdagi ochib ko'rilgan darslar (L6, L13…)
   * ham tushib, joriy dars esa ko'rinmay qolardi (2026-12-06).
   * `words` — bellashuvga tushadigan EN so'zlar soni (o'yin savollari bilan bir xil sanoq);
   * 0 bo'lsa faqat joriy dars qaytariladi (ilova uni xira, tanlab bo'lmaydigan qilib ko'rsatadi).
   * Tartib: global dars tartibi (bo'lim, keyin dars raqami).
   */
  async getVocabSources(userId: string) {
    const [order, reached, completed] = await Promise.all([
      this.lessonGating.getPublishedLessonOrder(),
      this.lessonGating.getReachedLessonIds(userId),
      this.lessonGating.getCompletedLessonIds(userId),
    ]);
    // Teacher/admin (cheklovsiz) — lug'ati bor hamma darslar
    const lessons = reached ? order.filter((l) => reached.has(l.id)) : order;
    if (!lessons.length) return [];

    const ids = lessons.map((l) => l.id);
    const [counts, units]: [
      Array<{ lessonId: string; words: number }>,
      Array<{ id: string; number: number | null }>,
    ] = await Promise.all([
      this.ds.query(
        `SELECT src.lesson_id AS "lessonId", COUNT(*)::int AS words
           FROM vocabulary_relations r
           JOIN vocabularys src ON src.id = r.vocabulary_id AND src.lang = 'en'
          WHERE src.lesson_id = ANY($1::uuid[])
          GROUP BY src.lesson_id`,
        [ids],
      ),
      this.ds.query(`SELECT id, number FROM units WHERE id = ANY($1::uuid[])`, [
        [...new Set(lessons.map((l) => l.unitId).filter(Boolean))],
      ]),
    ]);
    const wordsBy = new Map(counts.map((c) => [c.lessonId, Number(c.words)]));
    const unitNo = new Map(units.map((u) => [u.id, u.number]));

    // Lug'atsiz darslardan faqat joriy (birinchi tugatilmagan) dars qoldiriladi — o'quvchi
    // o'zi turgan darsni ko'rsin; mustaqil talabada yuzlab bo'sh dars chiqib ketmasin.
    const currentId = reached ? lessons.find((l) => !completed.has(l.id))?.id : undefined;
    return lessons
      .map((l) => ({
        id: l.id,
        orderIndex: l.orderIndex ?? null,
        unitNumber: l.unitId ? (unitNo.get(l.unitId) ?? null) : null,
        title: l.lessonName ?? null,
        words: wordsBy.get(l.id) ?? 0,
        current: !completed.has(l.id),
      }))
      .filter((x) => x.words > 0 || x.id === currentId);
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  /**
   * Kimdir qabul qildi / rad etdi / chiqdi: hamma javob bergan bo'lsa — o'yin boshlanadi
   * (yoki hech kim qolmasa — tugaydi), aks holda xonadagilarga yangi ro'yxat yuboriladi.
   */
  private async afterLobbyChange(m: ManguMatch) {
    const pending = await this.parts.count({ where: { matchId: m.id, status: PS.invited } });
    if (pending === 0) {
      await this.game.begin(m).catch(() => undefined);
      return;
    }
    await this.notifyLobby(m.id);
  }

  /** Kutish xonasidagilarga: holat + kim qaysi holatda (socket) */
  private async notifyLobby(matchId: string) {
    const m = await this.matches.findOne({ where: { id: matchId } });
    if (!m) return;
    const rows: Array<{ userId: string; status: PS }> = await this.ds.query(
      `SELECT user_id AS "userId", status FROM mangu_participants WHERE match_id = $1`,
      [matchId],
    );
    this.game.emit(
      rows.filter((r) => r.status !== PS.declined).map((r) => r.userId),
      { matchId, status: m.status, participants: rows },
    );
  }

  private async loadPeople(matchId: string): Promise<
    Array<{ userId: string; name: string; avatarUrl: string | null; status: PS; isHost: boolean }>
  > {
    return this.ds.query(
      `SELECT p.user_id AS "userId", CONCAT_WS(' ', u.first_name, u.last_name) AS name,
              u.avatar_url AS "avatarUrl", p.status, p.is_host AS "isHost"
         FROM mangu_participants p
         JOIN users u ON u.id = p.user_id
        WHERE p.match_id = $1
        ORDER BY p.is_host DESC, p.created_at, u.first_name`,
      [matchId],
    );
  }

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

  /** Ilova yopiq bo'lsa ham chaqiriq yetsin — push (ro'yxatga yozilmaydi, 30 s yashaydi) */
  private async pushInvite(m: ManguMatch, fromId: string, toIds: string[]) {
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
      // Dars yorlig'i L harfisiz (2026-12-11): «1, 2, 3-darslar»
      const lessonsLabel =
        ls.length > 3
          ? `${ls.length} ta dars`
          : ls.length
            ? `${ls.map((x) => x.n ?? '?').join(', ')}-${ls.length > 1 ? 'darslar' : 'dars'}`
            : '';
      const typeNames: Record<string, string> = { test: 'Test', write: 'Yozish', listen: 'Eshitish' };
      const typesLabel = (m.types ?? []).map((t) => typeNames[t] ?? t).join(' + ');
      const details = [`${m.wordCount} so'z`, typesLabel, lessonsLabel].filter(Boolean).join(' · ');
      const group = toIds.length > 1;
      await this.push.send(
        toIds.map((userId) => ({
          userId,
          title: group
            ? `${name} sizni guruh bellashuviga chaqirdi`
            : `${name} sizni Mangu'ga chaqirdi`,
          body: `${details} — ${MANGU_INVITE_TTL_SEC} s ichida javob bering`,
          channelId: 'default',
          data: { type: 'mangu_invite', matchId: m.id, action: { type: 'mangu', id: m.id } },
        })),
      );
    } catch {
      /* push yetmasa ham ilova ichidagi banner (socket / so'rov) ishlaydi */
    }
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

  /** Hamma tanlanganlar shu guruhda bo'lishi shart */
  private async assertSameGroup(ids: string[], groupId: string | null) {
    if (!groupId) throw new BadRequestException("Guruhga qo'shilmagansiz");
    const r: Array<{ n: number }> = await this.ds.query(
      `SELECT COUNT(DISTINCT user_id)::int AS n FROM group_members WHERE group_id = $1 AND user_id = ANY($2::uuid[])`,
      [groupId, ids],
    );
    if (Number(r[0]?.n ?? 0) !== ids.length) throw new ForbiddenException('Guruhdosh emas');
  }

  private async getOpenedLessonIds(userId: string, ids: string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const reached = await this.lessonGating.getReachedLessonIds(userId);
    if (!reached) return ids; // teacher/admin — cheklovsiz
    return ids.filter((id) => reached.has(id));
  }

  /**
   * Tarix (2026-12-12): o'quvchi oxirigacha qatnashgan, tugagan bellashuvlar (oxirgi 50 ta).
   * Bitta so'rov: o'rin, ball, o'yinchilar soni, raqiblar ismi (3 tagacha) va shu bellashuvdan olingan coin.
   */
  async getHistory(userId: string) {
    const rows: any[] = await this.ds.query(
      `SELECT m.id, m.mode, m.word_count, m.finished_at,
              me.place, me.score, me.total_ms,
              (SELECT COUNT(*)::int FROM mangu_participants p2
                WHERE p2.match_id = m.id AND p2.status = 'accepted') AS players,
              (SELECT COALESCE(SUM(x.amount), 0)::int FROM xp_transactions x
                WHERE x.reference_id = m.id AND x.user_id = $1 AND x.source = 'mangu') AS coins,
              (SELECT COALESCE(json_agg(json_build_object('firstName', u.first_name, 'lastName', u.last_name,
                                                          'avatarUrl', u.avatar_url, 'place', o.place) ORDER BY o.place NULLS LAST), '[]'::json)
                 FROM (SELECT * FROM mangu_participants p3
                        WHERE p3.match_id = m.id AND p3.user_id <> $1 AND p3.status = 'accepted'
                        ORDER BY p3.place NULLS LAST LIMIT 3) o
                 JOIN users u ON u.id = o.user_id) AS opponents
         FROM mangu_participants me
         JOIN mangu_matches m ON m.id = me.match_id
        WHERE me.user_id = $1 AND me.status = 'accepted' AND m.status = 'finished'
        ORDER BY COALESCE(m.finished_at, m.created_at) DESC
        LIMIT 50`,
      [userId],
    );
    return rows.map((r) => ({
      matchId: r.id as string,
      mode: r.mode as string,
      wordCount: Number(r.word_count) || 0,
      finishedAt: r.finished_at,
      place: r.place === null ? null : Number(r.place),
      score: Number(r.score) || 0,
      totalMs: Number(r.total_ms) || 0,
      players: Number(r.players) || 0,
      coins: Number(r.coins) || 0,
      opponents: (r.opponents ?? []) as { firstName: string | null; lastName: string | null; avatarUrl: string | null; place: number | null }[],
    }));
  }
}
