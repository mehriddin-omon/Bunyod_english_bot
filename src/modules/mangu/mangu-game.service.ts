import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import {
  MANGU_INVITE_TTL_SEC,
  ManguMatch,
  ManguStatus,
  ManguVocabType,
} from 'src/common/core/entitys/mangu-match.entity';
import {
  ManguParticipant,
  ManguParticipantStatus as PS,
} from 'src/common/core/entitys/mangu-participant.entity';
import { XpService } from '../gamification/xp.service';
import { XpSource } from 'src/common/utils/enum';
import { ChatBus } from '../chat/chat-realtime';

export interface ManguQuestion {
  idx: number;
  type: ManguVocabType;
  /** Vocabulary (EN) id — javob tekshirish uchun */
  wordId: string;
  /** Ko'rsatiladigan so'z: test · listen — EN, write — UZ (o'quvchi inglizchasini yozadi) */
  word: string;
  /** To'g'ri javob: test · listen — UZ tarjima, write — EN so'z */
  answer: string;
  /** test · listen uchun 4 variant (correct variant orasida) */
  options?: string[];
  /** listen uchun audio fayl id (expo-audio bilan ijro etiladi) */
  voiceFileId?: string | null;
  ipa?: string | null;
}

export interface ManguQuestionPublic {
  idx: number;
  type: ManguVocabType;
  word: string;
  options?: string[];
  voiceFileId?: string | null;
  ipa?: string | null;
}

export interface AnswerRecord {
  idx: number;
  value: string;
  correct: boolean;
  elapsedMs: number;
}

/** Bir savolga beriladigan vaqt (ilovadagi taymer bilan bir xil) */
export const MANGU_QUESTION_SEC = 15;
/** Kutish xonasi shuncha soniyadan keyin yopiladi (chaqiriq 30 s + tarmoq zaxirasi) */
export const MANGU_LOBBY_CLOSE_SEC = MANGU_INVITE_TTL_SEC + 2;
/** O'tish animatsiyasi + 3·2·1 */
const INTRO_SEC = 8;
/** Sekin telefon / tarmoq uchun zaxira — shundan keyin o'yin hech kimni kutmay yakunlanadi */
const GRACE_SEC = 20;

/** Ilovaga real vaqt xabari (socket, `/chat` namespace, `user:<id>` xonasi) */
export const MANGU_EVENT = 'mangu:update';
export const MANGU_INVITE_EVENT = 'mangu:invite';

interface PlayerRow {
  id: string;
  userId: string;
  isHost: boolean;
  status: PS;
  progress: number;
  score: number;
  totalMs: number;
  place: number | null;
  answers: AnswerRecord[] | null;
  name: string;
  avatarUrl: string | null;
}

/** UPDATE ... natijasi (TypeORM postgres: `[rows, rowCount]`) → o'zgargan qatorlar soni */
function affectedOf(res: unknown): number {
  if (Array.isArray(res) && typeof res[1] === 'number') return res[1];
  if (Array.isArray(res)) return res.length;
  return 0;
}

/**
 * O'rin: ball ↓ → javob berilgan savollar ↓ → umumiy vaqt ↑ (kim tezroq — o'sha yuqorida).
 * Uchalasi ham aynan teng bo'lsagina bir xil o'rin (amalda deyarli bo'lmaydi — vaqt ms'da).
 */
export function rankPlayers<T extends { score: number; progress: number; totalMs: number }>(
  list: T[],
): Array<{ p: T; place: number }> {
  const sorted = [...list].sort(
    (a, b) => b.score - a.score || b.progress - a.progress || a.totalMs - b.totalMs,
  );
  const out: Array<{ p: T; place: number }> = [];
  let place = 0;
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    if (!prev || prev.score !== p.score || prev.progress !== p.progress || prev.totalMs !== p.totalMs) {
      place = i + 1;
    }
    out.push({ p, place });
  });
  return out;
}

/**
 * O'rin coinlari (2026-12-12, Mehriddin): har to'g'ri javob uchun coin YO'Q, faqat o'rin uchun.
 * 2 kishilik: 1-o'rin 5, 2-o'rin 3. 3+ kishilik: 1-o'rin 10, 2-o'rin 5, 3-o'rin 3.
 */
export function placeBonus(place: number, players: number): number {
  const table = players <= 2 ? [5, 3] : [10, 5, 3];
  return table[place - 1] ?? 0;
}

/**
 * MANGU — o'yin logikasi (2026-11; 3.0 — guruh bellashuvi, 2026-12-12).
 *
 * Oqim: kutish xonasi (`waiting_opponent`) → `begin()` — savollar BIR marta yoziladi, status
 * `in_progress` → har o'yinchi o'z tezligida javob beradi (o'z qatoriga, `mangu_participants`)
 * → hamma tugatsa yoki `deadline_at` o'tsa `finish()` — o'rinlar va o'rin coinlari.
 *
 * Yuklama (CPU, 2026-12): jonli holat socket orqali (`mangu:update`) ketadi — ilova holatni
 * tez-tez so'ramaydi. `GET state?lite=1` savollar ro'yxatisiz qaytadi (ilovada bor).
 * Taymerlar shu jarayonda; restartda yo'qolsa — holat so'ralganda `settle()` yetkazadi.
 */
@Injectable()
export class ManguGameService implements OnModuleDestroy {
  private readonly logger = new Logger(ManguGameService.name);
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    @InjectRepository(ManguMatch) private readonly matches: Repository<ManguMatch>,
    @InjectRepository(ManguParticipant) private readonly parts: Repository<ManguParticipant>,
    private readonly xp: XpService,
    private readonly ds: DataSource,
    private readonly bus: ChatBus,
  ) {}

  onModuleDestroy() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  // ─── Endpointlar ──────────────────────────────────────────────────────────

  /** POST /mangu/matches/:id/start — o'yin holati (savollar bilan). Savollar `begin()` da yoziladi. */
  async startMatch(userId: string, matchId: string) {
    let m = await this.matches.findOne({ where: { id: matchId } });
    if (!m) throw new NotFoundException();
    let rows = await this.loadRows(matchId, userId);
    this.assertMember(m, rows, userId);
    if (
      m.status === ManguStatus.canceled ||
      m.status === ManguStatus.declined ||
      m.status === ManguStatus.expired
    ) {
      throw new BadRequestException('Bellashuv tugagan');
    }
    if (await this.settle(m)) {
      m = (await this.matches.findOne({ where: { id: matchId } }))!;
      rows = await this.loadRows(matchId, userId);
    }
    return this.toState(m, rows, userId, false);
  }

  /** GET /mangu/matches/:id/state — holat (zaxira so'rov; asosiysi socket) */
  async getState(userId: string, matchId: string, lite = false) {
    let m = await this.matches.findOne({ where: { id: matchId } });
    if (!m) throw new NotFoundException();
    let rows = await this.loadRows(matchId, userId);
    this.assertMember(m, rows, userId);
    if (await this.settle(m)) {
      m = (await this.matches.findOne({ where: { id: matchId } }))!;
      rows = await this.loadRows(matchId, userId);
    }
    return this.toState(m, rows, userId, lite);
  }

  /** POST /mangu/matches/:id/answer — javob yuborish */
  async submitAnswer(
    userId: string,
    matchId: string,
    body: { idx: number; value: string; elapsedMs?: number },
    lite = false,
  ) {
    const m = await this.matches.findOne({ where: { id: matchId } });
    if (!m) throw new NotFoundException();
    const me = await this.parts.findOne({ where: { matchId, userId } });
    if (!me) throw new ForbiddenException();
    if (m.status !== ManguStatus.in_progress) {
      throw new BadRequestException("O'yin jarayonda emas");
    }
    if (me.status !== PS.accepted) throw new BadRequestException("Siz bu o'yindan chiqqansiz");
    if (body.idx !== me.progress) {
      // Ilovaga tartibdan chiqib javob yuborishga yo'l qo'ymaymiz
      throw new BadRequestException('Savol tartibi mos emas');
    }
    const questions = m.questions as ManguQuestion[];
    const q = questions[body.idx];
    if (!q) throw new BadRequestException('Savol topilmadi');

    const correct = this.checkAnswer(q, body.value);
    const limitMs = MANGU_QUESTION_SEC * 1000;
    const record: AnswerRecord = {
      idx: body.idx,
      value: (body.value ?? '').slice(0, 200),
      correct,
      // Vaqt — o'rin uchun (ball teng bo'lsa). Har savol 15 s bilan cheklanadi.
      elapsedMs: Math.max(0, Math.min(limitMs, Math.floor(body.elapsedMs ?? limitMs))),
    };
    const done = body.idx + 1 >= m.wordCount;

    // Atomik: faqat o'z qatori, faqat kutilgan savol bo'lsa (ikki marta bosilsa ikkinchisi o'tmaydi)
    const res = await this.ds.query(
      `UPDATE mangu_participants
          SET answers = answers || $2::jsonb,
              progress = progress + 1,
              score = score + $3,
              total_ms = total_ms + $4,
              finished_at = CASE WHEN $5::boolean THEN now() ELSE finished_at END,
              updated_at = now()
        WHERE id = $1 AND progress = $6 AND status = 'accepted'`,
      [me.id, JSON.stringify([record]), correct ? 1 : 0, record.elapsedMs, done, body.idx],
    );
    if (!affectedOf(res)) throw new BadRequestException('Savol tartibi mos emas');

    // Hamma tugatdimi?
    const left: Array<{ n: number }> = await this.ds.query(
      `SELECT COUNT(*)::int AS n FROM mangu_participants
        WHERE match_id = $1 AND status = 'accepted' AND progress < $2`,
      [matchId, m.wordCount],
    );
    if (Number(left[0]?.n ?? 0) === 0) await this.finish(matchId);
    else await this.emitBoard(m);

    const fresh = (await this.matches.findOne({ where: { id: matchId } }))!;
    return this.toState(fresh, await this.loadRows(matchId, userId), userId, lite);
  }

  /** O'yin paytida chiqib ketish — bali saqlanadi, boshqalar uni kutmaydi */
  async leave(userId: string, m: ManguMatch) {
    const res = await this.ds.query(
      // Hamma savolga javob berib bo'lgan o'yinchi chiqib ketsa ham natijasi (va coini) saqlanadi
      `UPDATE mangu_participants SET status = 'left', updated_at = now()
        WHERE match_id = $1 AND user_id = $2 AND status = 'accepted' AND progress < $3`,
      [m.id, userId, m.wordCount],
    );
    if (!affectedOf(res)) return;
    const left: Array<{ n: number }> = await this.ds.query(
      `SELECT COUNT(*)::int AS n FROM mangu_participants
        WHERE match_id = $1 AND status = 'accepted' AND progress < $2`,
      [m.id, m.wordCount],
    );
    if (Number(left[0]?.n ?? 0) === 0) await this.finish(m.id);
    else await this.emitBoard(m);
  }

  // ─── Kutish xonasi → o'yin ────────────────────────────────────────────────

  /** Kutish xonasi 30 s dan keyin o'zi yopiladi (cron yo'q — jarayon ichidagi taymer) */
  scheduleLobby(m: ManguMatch) {
    const closeAt = new Date(m.createdAt).getTime() + MANGU_LOBBY_CLOSE_SEC * 1000 + 200;
    this.schedule(`lobby:${m.id}`, closeAt - Date.now(), async () => {
      const fresh = await this.matches.findOne({ where: { id: m.id } });
      if (fresh) await this.settle(fresh);
    });
  }

  /**
   * Muddati o'tgan holatni yetkazadi: kutish xonasi yopilishi kerak bo'lsa — `begin()`,
   * o'yin muddati o'tgan bo'lsa — `finish()`. Biror narsa o'zgarsa true.
   */
  async settle(m: ManguMatch): Promise<boolean> {
    if (m.status === ManguStatus.waiting_opponent) {
      const age = (Date.now() - new Date(m.createdAt).getTime()) / 1000;
      if (age < MANGU_LOBBY_CLOSE_SEC) return false;
      await this.begin(m).catch((e) => this.logger.warn(`mangu begin ${m.id}: ${(e as Error).message}`));
      return true;
    }
    if (m.status === ManguStatus.accepted) {
      // Deploydan oldin qabul qilingan (eski oqim) — savollar hali yozilmagan
      await this.begin(m).catch((e) => this.logger.warn(`mangu begin ${m.id}: ${(e as Error).message}`));
      return true;
    }
    if (m.status === ManguStatus.in_progress && m.deadlineAt && new Date(m.deadlineAt).getTime() <= Date.now()) {
      await this.finish(m.id);
      return true;
    }
    return false;
  }

  /**
   * O'yinni boshlash: qabul qilganlar (chaqiruvchi + kamida 1 raqib) bilan. Savollar shu yerda
   * BIR marta yoziladi — hamma bir xil tartibni ko'radi. Javob bermaganlar `expired` bo'ladi.
   * Bir vaqtda ikki joydan chaqirilsa ham bittasi yozadi (status sharti).
   */
  async begin(m: ManguMatch): Promise<void> {
    if (m.status !== ManguStatus.waiting_opponent && m.status !== ManguStatus.accepted) return;
    const parts = await this.parts.find({ where: { matchId: m.id } });
    const accepted = parts.filter((p) => p.status === PS.accepted);
    const open = [ManguStatus.waiting_opponent, ManguStatus.accepted];

    if (accepted.length < 2) {
      // Hech kim qabul qilmadi
      const next = parts.some((p) => p.status === PS.declined) ? ManguStatus.declined : ManguStatus.expired;
      const r = await this.matches
        .createQueryBuilder()
        .update(ManguMatch)
        .set({ status: next, finishedAt: () => 'NOW()' })
        .where('id = :id AND status IN (:...open)', { id: m.id, open })
        .execute();
      if (r.affected) {
        await this.ds.query(
          `UPDATE mangu_participants SET status = 'expired', updated_at = now() WHERE match_id = $1 AND status = 'invited'`,
          [m.id],
        );
        this.clearTimer(`lobby:${m.id}`);
        this.emit(parts.map((p) => p.userId), { matchId: m.id, status: next });
      }
      return;
    }

    let questions: ManguQuestion[];
    try {
      questions = await this.generateQuestions(m);
    } catch (e) {
      await this.matches
        .createQueryBuilder()
        .update(ManguMatch)
        .set({ status: ManguStatus.canceled, finishedAt: () => 'NOW()' })
        .where('id = :id AND status IN (:...open)', { id: m.id, open })
        .execute();
      this.clearTimer(`lobby:${m.id}`);
      this.emit(parts.map((p) => p.userId), { matchId: m.id, status: ManguStatus.canceled });
      throw e;
    }

    // So'z yetmasa savol kamroq chiqadi — o'yin shu songa qarab tugaydi (ilgari indeks hech qachon yetmasdi)
    const wordCount = questions.length;
    const deadlineSec = wordCount * MANGU_QUESTION_SEC + INTRO_SEC + GRACE_SEC;
    const guest = accepted.find((p) => !p.isHost);
    const r = await this.matches
      .createQueryBuilder()
      .update(ManguMatch)
      .set({
        questions,
        wordIds: questions.map((q) => q.wordId),
        wordCount,
        status: ManguStatus.in_progress,
        startedAt: () => 'NOW()',
        deadlineAt: () => `NOW() + make_interval(secs => ${deadlineSec})`,
        // Eski ilova (1×1) raqib ismini player2 dan o'qiydi
        ...(m.player2Id ? {} : { player2Id: guest?.userId ?? null }),
      })
      .where('id = :id AND status IN (:...open)', { id: m.id, open })
      .execute();
    if (!r.affected) return; // boshqa so'rov allaqachon boshladi

    await this.ds.query(
      `UPDATE mangu_participants SET status = 'expired', updated_at = now() WHERE match_id = $1 AND status = 'invited'`,
      [m.id],
    );
    this.clearTimer(`lobby:${m.id}`);
    this.schedule(`end:${m.id}`, deadlineSec * 1000 + 500, () => this.finish(m.id));
    this.emit(
      parts.filter((p) => p.status !== PS.declined).map((p) => p.userId),
      { matchId: m.id, status: ManguStatus.in_progress },
    );
  }

  /** Yakunlash: o'rinlar (ball → vaqt), g'olib, bonus coinlar. Faqat bir marta ishlaydi. */
  async finish(matchId: string): Promise<void> {
    const r = await this.matches
      .createQueryBuilder()
      .update(ManguMatch)
      .set({ status: ManguStatus.finished, finishedAt: () => 'NOW()' })
      .where('id = :id AND status = :st', { id: matchId, st: ManguStatus.in_progress })
      .execute();
    if (!r.affected) return;
    this.clearTimer(`end:${matchId}`);

    const parts = await this.parts.find({
      where: { matchId },
      select: { id: true, userId: true, isHost: true, status: true, progress: true, score: true, totalMs: true },
    });
    const players = parts.filter((p) => p.status === PS.accepted || p.status === PS.left);
    const ranked = rankPlayers(players);
    if (ranked.length) {
      await this.ds.query(
        `UPDATE mangu_participants p SET place = v.place, updated_at = now()
           FROM unnest($1::uuid[], $2::int[]) AS v(id, place)
          WHERE p.id = v.id`,
        [ranked.map((x) => x.p.id), ranked.map((x) => x.place)],
      );
    }
    const firsts = ranked.filter((x) => x.place === 1);
    const winnerId = firsts.length === 1 ? firsts[0].p.userId : null;

    const m = await this.matches.findOne({ where: { id: matchId } });
    const host = parts.find((p) => p.isHost);
    const p2 = m?.player2Id ? parts.find((p) => p.userId === m.player2Id) : undefined;
    await this.matches.update(matchId, {
      winnerId,
      // Eski ilova uchun (1×1 hisob)
      player1Score: host?.score ?? 0,
      player1Index: host?.progress ?? 0,
      player2Score: p2?.score ?? 0,
      player2Index: p2?.progress ?? 0,
    });

    // O'rin coinlari — faqat oxirigacha qolgan va kamida 1 ta to'g'ri javob berganlarga
    // (javob bermay o'tirib coin yig'ishning oldini oladi)
    for (const x of ranked) {
      if (x.p.status !== PS.accepted || x.p.score <= 0) continue;
      const bonus = placeBonus(x.place, players.length);
      if (!bonus) continue;
      await this.xp.award({
        userId: x.p.userId,
        amount: bonus,
        source: XpSource.mangu,
        referenceId: matchId,
        referenceKey: `mangu:${matchId}:place${x.place}:${x.p.userId}`,
      });
    }

    this.emit(
      players.map((p) => p.userId),
      { matchId, status: ManguStatus.finished },
    );
  }

  // ─── Real vaqt ────────────────────────────────────────────────────────────

  emit(userIds: string[], data: Record<string, unknown>, event = MANGU_EVENT) {
    const recipients = [...new Set(userIds.filter(Boolean))];
    if (!recipients.length) return;
    try {
      this.bus.publish({ recipients, event, data });
    } catch {
      /* socket bo'lmasa ilova zaxira so'rov bilan oladi */
    }
  }

  /** Poyga chizig'i uchun yengil ro'yxat — har javobdan keyin o'yindagilarga */
  async emitBoard(m: ManguMatch) {
    const rows: Array<{ userId: string; status: PS; progress: number; score: number }> = await this.ds.query(
      `SELECT user_id AS "userId", status, progress, score FROM mangu_participants
        WHERE match_id = $1 AND status IN ('accepted', 'left')`,
      [m.id],
    );
    this.emit(
      rows.map((r) => r.userId),
      { matchId: m.id, status: m.status, players: rows },
    );
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private schedule(key: string, ms: number, fn: () => Promise<unknown>) {
    this.clearTimer(key);
    const t = setTimeout(() => {
      this.timers.delete(key);
      fn().catch((e) => this.logger.warn(`mangu ${key}: ${(e as Error).message}`));
    }, Math.max(0, ms));
    t.unref?.();
    this.timers.set(key, t);
  }

  private clearTimer(key: string) {
    const t = this.timers.get(key);
    if (t) clearTimeout(t);
    this.timers.delete(key);
  }

  private assertMember(m: ManguMatch, rows: PlayerRow[], userId: string) {
    if (rows.some((r) => r.userId === userId)) return;
    if (m.player1Id === userId || m.player2Id === userId) return;
    throw new ForbiddenException();
  }

  private async loadRows(matchId: string, viewerId: string): Promise<PlayerRow[]> {
    return this.ds.query(
      `SELECT p.id, p.user_id AS "userId", p.is_host AS "isHost", p.status, p.progress, p.score,
              p.total_ms AS "totalMs", p.place,
              CASE WHEN p.user_id = $2 THEN p.answers END AS answers,
              CONCAT_WS(' ', u.first_name, u.last_name) AS name, u.avatar_url AS "avatarUrl"
         FROM mangu_participants p
         JOIN users u ON u.id = p.user_id
        WHERE p.match_id = $1
        ORDER BY p.is_host DESC, p.created_at`,
      [matchId, viewerId],
    );
  }

  private checkAnswer(q: ManguQuestion, value: string): boolean {
    const v = normalize(value);
    const expected = normalize(q.answer);
    if (!v || !expected) return false;
    if (q.type === 'write') {
      // Yozishda bo'sh belgilar / tinish belgilari / katta-kichik harf farqi yo'q.
      // Vergul bilan ajralgan tarjimalardan BIRI to'g'ri bo'lsa ham to'g'ri.
      // Bo'lish XOM javobdan: normalize vergulni olib tashlaydi (ilgari variantlar ajralmas edi)
      const parts = (q.answer ?? '').split(/[,/;|]/).map(normalize).filter(Boolean);
      return parts.includes(v) || expected === v;
    }
    return v === expected;
  }

  private async generateQuestions(m: ManguMatch): Promise<ManguQuestion[]> {
    // Tanlangan darslarning EN so'zlari va ularning UZ tarjimalari
    const rows: Array<{ id: string; word: string; uz: string; voiceFileId: string | null; ipa: string | null }> = await this.ds.query(
      `SELECT src.id, src.word, trg.word AS uz, src.voice_file_id AS "voiceFileId", src.ipa
         FROM vocabulary_relations r
         JOIN vocabularys src ON src.id = r.vocabulary_id
         JOIN vocabularys trg ON trg.id = r.translation_id
        WHERE src.lesson_id = ANY($1::uuid[]) AND src.lang = 'en'`,
      [m.lessonIds],
    );
    if (rows.length === 0) {
      throw new BadRequestException("Tanlangan mavzularda so'z topilmadi");
    }

    const shuffled = shuffle(rows);
    const picked = shuffled.slice(0, Math.min(m.wordCount, shuffled.length));
    const pool = rows.map((r) => r.uz);

    const types = m.types as ManguVocabType[];
    const out: ManguQuestion[] = picked.map((p, i) => {
      const type = types[Math.floor(Math.random() * types.length)];
      // YOZISH (2026-12-05): o'zbekcha so'z beriladi, o'quvchi INGLIZCHASINI yozadi (lug'at mashqidagi kabi).
      // Talaffuz va transkripsiya yuborilmaydi — javobni aytib qo'ymasin.
      const write = type === 'write';
      const base: ManguQuestion = {
        idx: i,
        type,
        wordId: p.id,
        word: write ? p.uz : p.word,
        answer: write ? p.word : p.uz,
        voiceFileId: write ? null : p.voiceFileId,
        ipa: write ? null : p.ipa,
      };
      if (type === 'test' || type === 'listen') {
        base.options = this.buildOptions(p.uz, pool);
      }
      return base;
    });
    if (out.length < 5) throw new BadRequestException("So'zlar yetarli emas");
    return out;
  }

  private buildOptions(correct: string, pool: string[]): string[] {
    const uniq = Array.from(new Set(pool.filter((p) => p && p !== correct)));
    const distractors = shuffle(uniq).slice(0, 3);
    while (distractors.length < 3) distractors.push('—');
    return shuffle([correct, ...distractors]);
  }

  private toState(m: ManguMatch, rows: PlayerRow[], viewerId: string, lite: boolean) {
    const me = rows.find((r) => r.userId === viewerId);
    const players = rows.filter((r) => r.status === PS.accepted || r.status === PS.left);
    const others = players.filter((r) => r.userId !== viewerId);
    // Eski ilova (1×1) uchun «raqib» — eng yaxshi natijali boshqa o'yinchi
    const foe = [...others].sort((a, b) => b.score - a.score || b.progress - a.progress)[0];
    const finished = m.status === ManguStatus.finished;

    // Javoblarsiz savollar. `lite` — ilovada bor, qayta yuborilmaydi
    const questionsPublic: ManguQuestionPublic[] = lite
      ? []
      : (m.questions as ManguQuestion[]).map((q) => ({
          idx: q.idx,
          type: q.type,
          word: q.word,
          options: q.options,
          voiceFileId: q.voiceFileId,
          ipa: q.ipa,
        }));
    // To'g'ri javoblar faqat YAKUNDA
    const reveal = finished
      ? (m.questions as ManguQuestion[]).map((q) => ({ idx: q.idx, correct: q.answer }))
      : [];

    return {
      id: m.id,
      status: m.status,
      wordCount: m.wordCount,
      types: m.types,
      player1Id: m.player1Id,
      player2Id: m.player2Id,
      questions: questionsPublic,
      myIndex: me?.progress ?? 0,
      foeIndex: foe?.progress ?? 0,
      myScore: me?.score ?? 0,
      foeScore: foe?.score ?? 0,
      myAnswers: (me?.answers ?? []) as AnswerRecord[],
      winnerId: m.winnerId,
      reveal,
      startedAt: m.startedAt,
      finishedAt: m.finishedAt,
      // ─── 3.0 ───
      deadlineAt: m.deadlineAt,
      myStatus: me?.status ?? null,
      myPlace: me?.place ?? null,
      myTotalMs: me?.totalMs ?? 0,
      // Shu o'yindan olingan coin (faqat o'rin uchun; `finish()` bilan bir xil qoida)
      myCoins:
        finished && me?.status === PS.accepted && me.score > 0 && me.place
          ? placeBonus(me.place, players.length)
          : 0,
      players: players.map((r) => ({
        userId: r.userId,
        name: r.name,
        avatarUrl: r.avatarUrl,
        isHost: r.isHost,
        status: r.status,
        progress: r.progress,
        score: r.score,
        // Vaqt va o'rin — faqat yakunda
        totalMs: finished ? r.totalMs : null,
        place: finished ? r.place : null,
      })),
    };
  }
}

function normalize(s: string): string {
  return (s ?? '')
    .toLowerCase()
    .trim()
    .replace(/[.,!?;:"'`’ʼ‘]/g, '')
    .replace(/\s+/g, ' ');
}

function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
