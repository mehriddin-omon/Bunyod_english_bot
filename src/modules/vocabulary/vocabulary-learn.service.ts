import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, SelectQueryBuilder } from 'typeorm';
import { VocabularyRelation } from 'src/common/core/entitys/vocabulary-relation.entity';
import { VocabularyExample } from 'src/common/core/entitys/vocabulary-example.entity';
import {
  UserVocabularyProgress,
  VocabStatus,
} from 'src/common/core/entitys/user-vocabulary-progress.entity';
import {
  VocabularyPracticeLog,
  PracticeMode,
} from 'src/common/core/entitys/vocabulary-practice-log.entity';
import { VocabularySaved } from 'src/common/core/entitys/vocabulary-saved.entity';
import { VocabularyLentaState } from 'src/common/core/entitys/vocabulary-lenta-state.entity';
import { VocabularyComment } from 'src/common/core/entitys/vocabulary-comment.entity';
import { Lesson } from 'src/common/core/entitys/lesson.entity';
import { LessonGatingService } from 'src/common/services/lesson-gating.service';
import { XpService } from '../gamification/xp.service';
import { VocabularyCoinTestService } from './vocabulary-coin-test.service';
import { commentKey, meaningKey, MEANING_KEY_SQL } from './vocabulary-meta.util';
import { LEARN_RULES } from './vocabulary-learn.rules';
import { VocabularyCommentsService } from './vocabulary-comments.service';
import { VocabAnswerService } from './memory/vocab-answer.service';
import { wordMemory, WordMemory } from './memory/vocab-memory';
import type { VocabCollocation } from 'src/common/core/entitys/vocabulary-relation.entity';
import type { VocabLinkKind } from 'src/common/core/entitys/vocabulary-meaning-link.entity';

/**
 * LUG'AT — YANGI O'QISH OQIMI (2026-11, foydalanuvchi qarori).
 *
 * Dars → Lug'at uch bo'limdan iborat:
 *   A · Tanishuv  — shorts kartalari (rasm, talaffuz, tarjima, misol, izohlar).
 *                   Ko'rilgan so'z `seen_at` oladi.
 *   B · Testlash  — dars so'zlari 10 tadan BO'LAKLARGA bo'linadi (70 → 7);
 *                   5 tadan kam qoldiq oldingi bo'lakka qo'shiladi. Har bo'lak
 *                   3 pog'onali aylana lenta (eshitib tanlash → harf yig'ish →
 *                   yozish); holat `vocabulary_lenta_states` da. Coin yo'q,
 *                   so'z «o'rganilmoqda» ga o'tadi. 2+ marta xato qilingan,
 *                   hali mustahkam bo'lmagan so'zlar — «O'sish nuqtalari» (8-bo'lak).
 *   C · Coinli sinov — `VocabularyCoinTestService` (35 tadan qismlar).
 *
 * Asosiy «Lug'at» tabi:
 *   Lenta — FSRS takrori (2026-12-20, memory/vocab-memory.ts): kunlik chegara YO'Q;
 *     tartib: eng unutilayotgan (past R) → yangi so'zlar; «Lentani sozlash» 10/20 — takror ≈70% + yangi ≈30%.
 *     Har so'zning kundagi BIRINCHI javobi baholanadi (to'g'ri = Good, xato = Again).
 *   Lug'atim — bugungi takror kartasi, Saqlanganlar, O'sish nuqtalari, Darslar lug'ati.
 *
 * Hamma so'rov faqat talaba YETIB KELGAN darslar va uning lug'at to'plami
 * (`vocab_visible`) bo'yicha.
 */
export { LEARN_RULES };

const DAY_MS = 86_400_000;

/** Bo'laklar: [boshlanish, tugash) indekslari */
export function chunkRanges(
  total: number,
): { n: number; start: number; end: number }[] {
  const size = LEARN_RULES.chunkSize;
  if (total <= 0) return [];
  const full = Math.floor(total / size);
  const rem = total % size;
  const ranges: { n: number; start: number; end: number }[] = [];
  for (let i = 0; i < full; i++)
    ranges.push({ n: i + 1, start: i * size, end: (i + 1) * size });
  if (rem > 0) {
    if (rem >= LEARN_RULES.chunkMinTail || ranges.length === 0) {
      ranges.push({ n: ranges.length + 1, start: full * size, end: total });
    } else {
      ranges[ranges.length - 1].end = total;
    }
  }
  return ranges;
}

const STAGE_MODE: Record<number, PracticeMode> = {
  1: 'audio',
  2: 'typing',
  3: 'typing',
};

type ScopeKind =
  | { kind: 'chunk'; lessonId: string; n: number }
  | { kind: 'lessonGrowth'; lessonId: string }
  | { kind: 'growth' }
  | { kind: 'saved' };

function parseScope(scope: string): ScopeKind {
  if (scope === 'growth') return { kind: 'growth' };
  if (scope === 'saved') return { kind: 'saved' };
  const m = /^L:([0-9a-f-]{36}):(growth|\d{1,3})$/i.exec(scope ?? '');
  if (!m) throw new BadRequestException("scope noto'g'ri");
  if (m[2] === 'growth') return { kind: 'lessonGrowth', lessonId: m[1] };
  return { kind: 'chunk', lessonId: m[1], n: Number(m[2]) };
}

export interface LearnWord {
  pairId: string;
  word: string;
  translation: string;
  ipa: string | null;
  pos: string | null;
  imageUrl: string | null;
  voiceFileId: string | null;
  lessonId: string | null;
  /** dars ichidagi tartib (0 dan) */
  index: number;
  example: {
    englishText: string;
    uzbekText: string | null;
    highlightWord: string | null;
  } | null;
  status: VocabStatus;
  seen: boolean;
  saved: boolean;
  commentsCount: number;
  attempts: number;
  wrongAttempts: number;
  srsStep: number;
  nextReviewAt: string | null;
  /** Oxirgi urinish (ISO); hech ishlanmagan bo'lsa null */
  lastAttemptAt: string | null;
  /**
   * Xotira (FSRS, 2026-12-20): mustahkamlik foizi, yorliq, keyingi takror — YAGONA qoida (memory/vocab-memory.ts).
   * Ilova foizni o'zi hisoblamaydi, shu yerdan oladi.
   */
  memory: WordMemory;
  // ── 2026-12-09: bitta ma'no = bitta karta ──
  collocations: VocabCollocation[];
  /** Ma'noning to'plami (Sayohat…) — rasm ostida «Ko'rish ›» */
  category: LearnCategory | null;
  /**
   * Shu so'zning o'quvchi YETIB KELGAN darslardagi boshqa ma'nolari — «Tanish so'z» qatori
   * (book = band qilmoq kartasida «avval kitob deb o'rgangansiz · 1.2-dars ›»). Dars tartibida.
   */
  otherMeanings: LearnRef[];
  /** Sinonim/antonim ma'nolar — faqat o'quvchi yetib kelgan darslardagilari */
  links: (LearnRef & { kind: VocabLinkKind })[];
  /** Rasm ustidagi bitta izoh (qadalgan yoki ≥3 like); test/takror ekranlarida ko'rsatilmaydi */
  topComment: { id: string; body: string; likeCount: number; author: { name: string; initials: string } } | null;
}

export interface LearnCategory {
  id: string;
  name: string;
  icon: string | null;
  color: string | null;
  imageUrl: string | null;
}

/** Boshqa kartaga havola (bog'langan ma'no) */
export interface LearnRef {
  pairId: string;
  word: string;
  translation: string;
  ipa: string | null;
  voiceFileId: string | null;
  lessonId: string | null;
  /** «1.2» — dars kodi */
  lessonCode: string | null;
  /** O'quvchining shu ma'nodagi mustahkamlik foizi (wordMemory); baholanmagan — null */
  pct: number | null;
}

function lastAttemptIso(pr: UserVocabularyProgress | undefined): string | null {
  if (!pr || !pr.attempts) return null;
  const d = pr.lastAttemptAt ?? pr.lastReviewedAt ?? pr.updatedAt ?? null;
  return d ? new Date(d).toISOString() : null;
}

/** Xom SQL qatoridan (fsrs_* ustunlari) — yagona qoida `wordMemory` */
function memOf(r: {
  fsrs_stability?: number | null;
  fsrs_last_at?: Date | null;
  fsrs_last_grade?: number | null;
  next_review_at?: Date | null;
}): WordMemory {
  return wordMemory({
    fsrsStability: r.fsrs_stability != null ? Number(r.fsrs_stability) : null,
    fsrsLastAt: r.fsrs_last_at ?? null,
    fsrsLastGrade: r.fsrs_last_grade != null ? Number(r.fsrs_last_grade) : null,
    nextReviewAt: r.next_review_at ?? null,
  });
}

@Injectable()
export class VocabularyLearnService {
  constructor(
    @InjectRepository(VocabularyRelation)
    private readonly pairRepo: Repository<VocabularyRelation>,
    @InjectRepository(VocabularyExample)
    private readonly exampleRepo: Repository<VocabularyExample>,
    @InjectRepository(UserVocabularyProgress)
    private readonly progressRepo: Repository<UserVocabularyProgress>,
    @InjectRepository(VocabularyPracticeLog)
    private readonly logRepo: Repository<VocabularyPracticeLog>,
    @InjectRepository(VocabularySaved)
    private readonly savedRepo: Repository<VocabularySaved>,
    @InjectRepository(VocabularyLentaState)
    private readonly lentaRepo: Repository<VocabularyLentaState>,
    @InjectRepository(VocabularyComment)
    private readonly commentRepo: Repository<VocabularyComment>,
    @InjectRepository(Lesson)
    private readonly lessonRepo: Repository<Lesson>,
    private readonly lessonGating: LessonGatingService,
    private readonly xpService: XpService,
    private readonly coinTest: VocabularyCoinTestService,
    private readonly comments: VocabularyCommentsService,
    private readonly answers: VocabAnswerService,
  ) {}

  // ─── Dars lug'ati (A/B/C) ──────────────────────────────────────────────────

  /** Dars → Lug'at sahifasi: uch bo'lim holati */
  async getLessonHub(userId: string, lessonId: string) {
    const lesson = await this.assertLesson(userId, lessonId);
    const pairs = await this.loadPairs(userId, { lessonId });
    const pairIds = pairs.map((p) => p.id);
    const [progress, states, coin] = await Promise.all([
      this.progressMap(userId, pairIds),
      this.lentaRepo
        .createQueryBuilder('s')
        .where('s.user_id = :userId', { userId })
        .andWhere('s.scope LIKE :prefix', { prefix: `L:${lessonId}:%` })
        .getMany(),
      this.coinTest.getStatus(userId, lessonId),
    ]);
    const stateMap = new Map(states.map((s) => [s.scope, s]));

    const chunks = chunkRanges(pairs.length).map((r) => {
      const st = stateMap.get(`L:${lessonId}:${r.n}`);
      const s = st?.state ?? {};
      return {
        n: r.n,
        from: r.start + 1,
        to: r.end,
        total: r.end - r.start,
        status: st?.completedAt ? 'done' : st ? 'in_progress' : 'new',
        /** Tanishuvda ko'rilgan so'zlar soni (bo'lak qatoridagi yozuv uchun) */
        seen: pairs
          .slice(r.start, r.end)
          .filter((p) => progress.get(p.id)?.seenAt).length,
        /** joriy pog'ona (1–3), ilova yozadi */
        stage: typeof s.stage === 'number' ? s.stage : null,
        /** to'g'ri / urinish foizi, ilova yozadi — «Qaytadan ishlash» da BARCHA aylanalar bo'yicha
         *  (ilova `base` + joriy aylana), shuning uchun qayta ishlash bilan o'zgaradi */
        percent: typeof s.percent === 'number' ? s.percent : null,
      };
    });
    const growth = pairs.filter((p) => this.isGrowth(progress.get(p.id)));
    const growthState = stateMap.get(`L:${lessonId}:growth`);

    const seen = pairIds.filter((id) => progress.get(id)?.seenAt).length;
    const learning = pairIds.filter(
      (id) => progress.get(id)?.status === VocabStatus.learning,
    ).length;
    const mastered = pairIds.filter(
      (id) => progress.get(id)?.status === VocabStatus.mastered,
    ).length;

    return {
      lesson: this.lessonInfo(lesson),
      totalWords: pairs.length,
      tanishuv: { seen, total: pairs.length },
      testlash: {
        chunks,
        done: chunks.filter((c) => c.status === 'done').length,
        learning,
        growth: {
          count: growth.length,
          status: growthState?.completedAt
            ? 'done'
            : growthState
              ? 'in_progress'
              : 'new',
        },
      },
      mustahkam: { mastered, total: pairs.length },
      coin,
    };
  }

  /** Dars so'zlari (tartibda) — shorts va lenta uchun */
  async getLessonWords(userId: string, lessonId: string) {
    const lesson = await this.assertLesson(userId, lessonId);
    const pairs = await this.loadPairs(userId, { lessonId });
    return {
      lesson: this.lessonInfo(lesson),
      words: await this.toWords(userId, pairs),
    };
  }

  /** Tanishuv: shorts kartasi ko'rildi */
  async markSeen(userId: string, pairIds: string[]) {
    const ids = [...new Set((pairIds ?? []).filter(Boolean))].slice(0, 200);
    if (!ids.length) return { updated: 0 };
    const pairs = await this.pairRepo.find({
      where: { id: In(ids) },
      select: { id: true },
    });
    const valid = pairs.map((p) => p.id);
    const existing = await this.progressMap(userId, valid);
    const now = new Date();
    const toSave: UserVocabularyProgress[] = [];
    for (const id of valid) {
      let p = existing.get(id);
      if (p?.seenAt) continue;
      if (!p) p = this.answers.newProgress(userId, id);
      p.seenAt = now;
      toSave.push(p);
    }
    if (toSave.length) await this.answers.saveProgress(toSave);
    return { updated: toSave.length };
  }

  // ─── Testlash lentasi ──────────────────────────────────────────────────────

  /** Lenta holati + shu lentaning so'zlari */
  async getLenta(userId: string, scope: string) {
    const parsed = parseScope(scope);
    const words = await this.scopeWords(userId, parsed);
    const st = await this.lentaRepo.findOne({ where: { userId, scope } });
    return {
      scope,
      state: st?.state ?? null,
      completedAt: st?.completedAt ? st.completedAt.toISOString() : null,
      words,
    };
  }

  /**
   * Lenta holatini saqlash. `answers` — oxirgi saqlashdan beri berilgan
   * javoblar (so'z holatlari shular bo'yicha yangilanadi), `done` — 3 pog'ona
   * tugadi, `clearedPairIds` — «O'sish nuqtalari» dan chiqqan so'zlar,
   * `reset` — bo'lakni qaytadan boshlash.
   */
  async saveLenta(
    userId: string,
    body: {
      scope: string;
      state?: Record<string, unknown> | null;
      answers?: { pairId: string; stage: number; correct: boolean }[];
      done?: boolean;
      reset?: boolean;
      clearedPairIds?: string[];
    },
  ) {
    const parsed = parseScope(body.scope);
    if (parsed.kind === 'chunk' || parsed.kind === 'lessonGrowth')
      await this.assertLesson(userId, parsed.lessonId);

    const now = new Date();
    let st = await this.lentaRepo.findOne({
      where: { userId, scope: body.scope },
    });
    if (!st)
      st = this.lentaRepo.create({
        userId,
        scope: body.scope,
        state: {},
        completedAt: null,
      });
    if (body.reset) {
      st.state = {};
      st.completedAt = null;
    }
    if (body.state && typeof body.state === 'object') {
      const json = JSON.stringify(body.state);
      if (json.length > 64_000)
        throw new BadRequestException('Lenta holati juda katta');
      st.state = body.state;
    }
    if (body.done) st.completedAt = now;
    await this.lentaRepo.save(st);

    const answers = (body.answers ?? [])
      .filter((a) => a && a.pairId)
      .slice(0, 300);
    const cleared = [...new Set(body.clearedPairIds ?? [])];
    if (answers.length) {
      // Yagona yozish joyi: hisoblagichlar + FSRS (kuniga bitta baho) + log + juftlik statistikasi
      await this.answers.record(
        userId,
        answers.map((a) => ({ pairId: a.pairId, correct: !!a.correct, mode: STAGE_MODE[a.stage] ?? 'typing' })),
        { now },
      );
      await this.xpService.touchActivity(userId);
    }
    if (cleared.length) {
      // Eski ilova belgisi: «O'sish nuqtalari» dan chiqdi. Yangi qoidada ro'yxat wordMemory() bo'yicha (bayroq ishlatilmaydi).
      await this.progressRepo
        .createQueryBuilder()
        .update()
        .set({ growthCleared: true })
        .where('user_id = :userId AND pair_id IN (:...ids)', { userId, ids: cleared })
        .execute();
    }

    return {
      scope: st.scope,
      completedAt: st.completedAt ? st.completedAt.toISOString() : null,
    };
  }

  /** «O'sish nuqtalari»: darsniki (lessonId bilan) yoki hamma yetib kelgan darslar */
  async getGrowth(userId: string, lessonId?: string) {
    if (lessonId) await this.assertLesson(userId, lessonId);
    const words = await this.scopeWords(
      userId,
      lessonId ? { kind: 'lessonGrowth', lessonId } : { kind: 'growth' },
    );
    return { count: words.length, words };
  }

  // ─── Saqlangan so'zlar ─────────────────────────────────────────────────────

  async getSaved(userId: string) {
    const words = await this.scopeWords(userId, { kind: 'saved' });
    return { count: words.length, pairIds: words.map((w) => w.pairId), words };
  }

  async save(userId: string, pairId: string) {
    const pair = await this.pairRepo.findOne({
      where: { id: pairId },
      select: { id: true },
    });
    if (!pair) throw new NotFoundException("So'z topilmadi");
    await this.savedRepo
      .createQueryBuilder()
      .insert()
      .into(VocabularySaved)
      .values({ userId, pairId })
      .orIgnore()
      .execute();
    return { pairId, saved: true };
  }

  async unsave(userId: string, pairId: string) {
    await this.savedRepo.delete({ userId, pairId });
    return { pairId, saved: false };
  }

  /** Lug'at qidiruvi: yetib kelgan darslarning barcha so'zlari (dars bo'yicha) */
  async getAllWords(userId: string) {
    const pairs = await this.loadPairs(userId, {});
    const lessonIds = [
      ...new Set(pairs.map((p) => p.vocabulary.lessonId).filter(Boolean)),
    ] as string[];
    const [lessons, words] = await Promise.all([
      lessonIds.length
        ? this.lessonRepo.find({
            where: { id: In(lessonIds) },
            relations: ['unit'],
          })
        : Promise.resolve([] as Lesson[]),
      this.toWords(userId, pairs, 0, undefined, false),
    ]);
    return {
      lessons: lessons
        .sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0))
        .map((l) => this.lessonInfo(l)),
      words,
    };
  }

  // ─── Darslar lug'ati ro'yxati ──────────────────────────────────────────────

  /** Yetib kelgan darslar: Tanishuv / Testlash / Mustahkam holati */
  async getLessonsProgress(userId: string) {
    // Ilgari yetib kelgan darslarning HAMMA so'zi entity sifatida yuklanib (har biriga
    // progress bilan) JS'da sanalardi. Endi sonlar bitta GROUP BY so'rovda olinadi.
    const reached = await this.lessonGating.getReachedLessonIds(userId);
    if (reached && !reached.size) return { lessons: [] };
    const counts: { lesson_id: string; total: number; seen: number; mastered: number }[] =
      await this.pairRepo.query(
        `SELECT src.lesson_id,
                count(*)::int AS total,
                count(p.seen_at)::int AS seen,
                count(*) FILTER (WHERE p.status = 'mastered')::int AS mastered
           FROM vocabulary_relations r
           JOIN vocabularys src ON src.id = r.vocabulary_id AND src.lang = 'en'
           JOIN vocabularys trg ON trg.id = r.translation_id
           LEFT JOIN user_vocabulary_progress p ON p.pair_id = r.id AND p.user_id = $1
          WHERE src.lesson_id IS NOT NULL
            AND ($2::uuid[] IS NULL OR src.lesson_id = ANY($2::uuid[]))
            AND vocab_visible($1, src.lesson_id, src.set_no)
          GROUP BY src.lesson_id`,
        [userId, reached ? [...reached] : null],
      );
    if (!counts.length) return { lessons: [] };
    const byLesson = new Map(counts.map((c) => [c.lesson_id, c]));
    const [lessons, states, completed] = await Promise.all([
      this.lessonRepo.find({
        where: { id: In([...byLesson.keys()]) },
        relations: ['unit'],
      }),
      this.lentaRepo
        .createQueryBuilder('s')
        .select(['s.scope'])
        .where('s.user_id = :userId', { userId })
        .andWhere('s.completed_at IS NOT NULL')
        .andWhere("s.scope LIKE 'L:%'")
        .getMany(),
      this.lessonGating.getCompletedLessonIds(userId),
    ]);
    const doneScopes = new Set(states.map((s) => s.scope));
    const rows = lessons
      .sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0))
      .map((l) => {
        const c = byLesson.get(l.id)!;
        const chunks = chunkRanges(Number(c.total));
        return {
          ...this.lessonInfo(l),
          current: !completed.has(l.id),
          total: Number(c.total),
          seen: Number(c.seen),
          chunksDone: chunks.filter((ch) => doneScopes.has(`L:${l.id}:${ch.n}`)).length,
          chunksTotal: chunks.length,
          mastered: Number(c.mastered),
        };
      });
    return { lessons: rows.reverse() };
  }

  // ─── Lenta (SRS takrori, «Lug'at» tabi) ────────────────────────────────────

  /** «Lug'atim» kartasi: bugun nechta qoldi */
  async getReviewSummary(userId: string) {
    const q = await this.buildReviewQueue(userId);
    return q.summary;
  }

  /** Bugungi lenta: kartalar tartibda + umumiy holat. `count` — «Lentani sozlash» tanlovi (10 · 20 · all) */
  async getReviewToday(userId: string, count: number | 'all' | null = null) {
    const q = await this.buildReviewQueue(userId, count);
    const words = await this.toWords(
      userId,
      q.items.map((i) => i.pair),
    );
    const lessonIds = [
      ...new Set(
        q.items.map((i) => i.pair.vocabulary.lessonId).filter(Boolean),
      ),
    ] as string[];
    const [lessons, counts] = await Promise.all([
      lessonIds.length
        ? this.lessonRepo.find({
            where: { id: In(lessonIds) },
            relations: ['unit'],
          })
        : Promise.resolve([] as Lesson[]),
      lessonIds.length
        ? this.lessonWordCounts(userId, lessonIds)
        : Promise.resolve(new Map<string, number>()),
    ]);
    const lessonMap = new Map<string, Lesson>(
      lessons.map((l) => [l.id, l] as [string, Lesson]),
    );
    return {
      summary: q.summary,
      quickCheckEvery: LEARN_RULES.quickCheckEvery,
      items: words.map((w, i) => {
        const l = w.lessonId ? lessonMap.get(w.lessonId) : null;
        return {
          ...w,
          kind: q.items[i].kind,
          lesson: l
            ? { ...this.lessonInfo(l), totalWords: counts.get(l.id) ?? 0 }
            : null,
        };
      }),
    };
  }

  /** «Esladim» / «Eslay olmadim» — Lug'at tabidagi takror */
  async answerReview(userId: string, pairId: string, remembered: boolean) {
    const pair = await this.pairRepo.findOne({
      where: { id: pairId },
      select: { id: true },
    });
    if (!pair) throw new NotFoundException("So'z topilmadi");
    const now = new Date();
    const rec = await this.answers.record(
      userId,
      [{ pairId, correct: remembered, mode: 'flashcard' }],
      { now, markReviewed: true },
    );
    await this.xpService.touchActivity(userId);
    const p = rec.progress.get(pairId);

    return {
      pairId,
      remembered,
      srsStep: p?.srsStep ?? 0,
      nextReviewAt: p?.nextReviewAt ? p.nextReviewAt.toISOString() : null,
      memory: wordMemory(p, now),
      summary: (await this.buildReviewQueue(userId)).summary,
    };
  }

  // ─── Shorts feed (2026-11, birlashtirilgan oqim) ────────────────────────

  /**
   * Shorts uchun sortlangan, paginatsiyali so'zlar.
   * Tartib (Lug'at tabi, lessonId yo'q):
   *         1) SRS muddati kelgan (qiynalish % bo'yicha)
   *         2) Yangi so'zlar (dars tartibida)
   *         3) Muddati kelmagan (qiynalish % bo'yicha) — lenta tugamaydi
   * Tartib (dars ichida, lessonId bor — 2026-11 qarori):
   *         1) Yangi so'zlar (dars tartibida) — darsdagi HAMMA so'z «o'rganilmoqda»
   *            bo'lmaguncha faqat yangilari chiqadi (10 ta ishlangach — keyingi 10 ta)
   *         2) O'rganilmoqda — qiynalish % bo'yicha (eng qiynalgan oldin), keyin muddati kelgani
   *         3) Mustahkam — oxirida
   */
  async getShortsFeed(
    userId: string,
    opts: { lessonId?: string; offset?: number; limit?: number },
  ) {
    const limit = Math.min(Math.max(opts.limit ?? 15, 1), 50);
    const offset = Math.max(opts.offset ?? 0, 0);

    if (opts.lessonId) await this.assertLesson(userId, opts.lessonId);

    const now = new Date();
    const { tomorrowStart } = this.dayBounds(now);
    const reached = await this.reachedSql(userId);

    const baseQb = () => {
      const qb = this.pairRepo
        .createQueryBuilder('r')
        .innerJoinAndSelect('r.vocabulary', 'src')
        .innerJoinAndSelect('r.translation', 'trg')
        .leftJoin('src.lesson', 'les')
        .leftJoin(
          UserVocabularyProgress,
          'p',
          'p.pair_id = r.id AND p.user_id = :userId',
          { userId },
        )
        .where('src.lang = :lang', { lang: 'en' })
        .andWhere('vocab_visible(:vsUser, src.lesson_id, src.set_no)', {
          vsUser: userId,
        });
      if (opts.lessonId)
        qb.andWhere('src.lesson_id = :lessonId', { lessonId: opts.lessonId });
      if (reached) qb.andWhere(reached[0], reached[1]);
      return qb;
    };

    // Umumiy son
    const total = await baseQb().getCount();

    // Sortlash: 3 ta guruh birlashtiriladi
    // Lug'at tabi: 0 = takror vaqti kelgan, 1 = yangi (baholanmagan), 2 = vaqti kelmagan
    // Dars ichida: 0 = new, 1 = learning, 2 = mastered
    // guruh ichida — hozirgi R o'sish tartibida (eng unutilayotgan → oldin; vocab_recall = wordMemory nusxasi)
    const sortGroupSql = opts.lessonId
      ? `CASE
           WHEN p.id IS NULL OR p.status = 'new' THEN 0
           WHEN p.status = 'mastered' THEN 2
           ELSE 1
         END`
      : `CASE
           WHEN p.fsrs_last_at IS NOT NULL AND p.next_review_at < :tomorrow THEN 0
           WHEN p.id IS NULL OR p.fsrs_last_at IS NULL THEN 1
           ELSE 2
         END`;
    const qb = baseQb()
      .addSelect(sortGroupSql, 'sort_group')
      .setParameter('tomorrow', tomorrowStart)
      .addSelect(`COALESCE(vocab_recall(p.fsrs_stability, p.fsrs_last_at, now()), 2)`, 'recall_now')
      .orderBy('sort_group', 'ASC')
      .addOrderBy('recall_now', 'ASC')
      .addOrderBy('p.next_review_at', 'ASC', 'NULLS LAST')
      .addOrderBy('les.orderIndex', 'ASC')
      .addOrderBy('src.orderIndex', 'ASC')
      .offset(offset)
      .limit(limit);

    const pairs = await qb.getMany();
    const words = await this.toWords(userId, pairs);

    return {
      words,
      total,
      offset,
      limit,
      hasMore: offset + pairs.length < total,
    };
  }

  /**
   * Shorts ichidagi 3 pog'onali mashq natijalari. Dars ichida ham, Lug'at tabida ham bir xil qoida
   * (2026-12-20): yagona `VocabAnswerService.record` — kunning birinchi javobi FSRS ga boradi.
   */
  async submitShortsPractice(
    userId: string,
    body: {
      lessonId?: string | null;
      answers: { pairId: string; stage: number; correct: boolean }[];
    },
  ) {
    if (body.lessonId) await this.assertLesson(userId, body.lessonId);

    const answers = (body.answers ?? [])
      .filter((a) => a && a.pairId)
      .slice(0, 300);
    if (!answers.length) return { updated: 0 };

    const rec = await this.answers.record(
      userId,
      answers.map((a) => ({ pairId: a.pairId, correct: !!a.correct, mode: STAGE_MODE[a.stage] ?? 'typing' })),
      // Lug'at tabida (darssiz) — takror hisoblanadi
      { markReviewed: !body.lessonId },
    );
    await this.xpService.touchActivity(userId);
    return { updated: rec.progress.size };
  }

  // ─── Ichki ────────────────────────────────────────────────────────────────

  private dayBounds(now = new Date()) {
    const off = LEARN_RULES.tzOffsetMin * 60_000;
    const todayStart = new Date(
      Math.floor((now.getTime() + off) / DAY_MS) * DAY_MS - off,
    );
    const tomorrowStart = new Date(todayStart.getTime() + DAY_MS);
    const dayKey = new Date(todayStart.getTime() + off)
      .toISOString()
      .slice(0, 10);
    return {
      todayStart,
      tomorrowStart,
      dayAfter: new Date(tomorrowStart.getTime() + DAY_MS),
      dayKey,
    };
  }

  /**
   * TAKROR NAVBATI (FSRS, 2026-12-20 — Mehriddin qarori: kunlik chegaralar yo'q).
   *  - takror: baholangan, `next_review_at` bugun yoki o'tgan so'zlar — eng past R (eng unutilayotgan) birinchi;
   *  - yangi: yetib kelgan darslarning hali baholanmagan so'zlari — avval Tanishuvda ko'rilganlari, keyin dars tartibida;
   *  - `count` (10/20): takror ≈70%, yangi ≈30%; biri yetmasa — ikkinchisidan to'ldiriladi. «all» — hammasi (≤200).
   *    `count` siz (eski ilova) — 60 tagacha, xuddi shu aralash bilan.
   *  Bir ma'no — navbatda bir marta. Sonlar ma'no bo'yicha.
   */
  private async buildReviewQueue(userId: string, count: number | 'all' | null = null) {
    const now = new Date();
    const { todayStart, tomorrowStart, dayAfter } = this.dayBounds(now);
    const reached = await this.reachedSql(userId);

    const progressQb = () => {
      const qb = this.progressRepo
        .createQueryBuilder('p')
        .innerJoin(VocabularyRelation, 'r', 'r.id = p.pair_id')
        .innerJoin('r.vocabulary', 'src')
        .innerJoin('r.translation', 'trg')
        .where('p.user_id = :userId', { userId })
        .andWhere('src.lang = :lang', { lang: 'en' })
        .andWhere('vocab_visible(:vsUser, src.lesson_id, src.set_no)', {
          vsUser: userId,
        });
      if (reached) qb.andWhere(reached[0], reached[1]);
      return qb;
    };
    const countMeanings = async (qb: ReturnType<typeof progressQb>) => {
      const r = await qb.select(`COUNT(DISTINCT ${MEANING_KEY_SQL()})::int`, 'n').getRawOne<{ n: number }>();
      return Number(r?.n ?? 0);
    };

    // Yangi so'zlar: hali baholanmagan (FSRS holati yo'q)
    const newQb = () => {
      const qb = this.pairRepo
        .createQueryBuilder('r')
        .innerJoinAndSelect('r.vocabulary', 'src')
        .innerJoinAndSelect('r.translation', 'trg')
        .leftJoin('src.lesson', 'les')
        .leftJoin(UserVocabularyProgress, 'p', 'p.pair_id = r.id AND p.user_id = :userId', { userId })
        .where('src.lang = :lang', { lang: 'en' })
        .andWhere('vocab_visible(:vsUser, src.lesson_id, src.set_no)', { vsUser: userId })
        .andWhere('(p.id IS NULL OR p.fsrs_last_at IS NULL)');
      if (reached) qb.andWhere(reached[0], reached[1]);
      return qb;
    };

    const cap = count === 'all' ? 200 : count ?? 60;
    const [dueRows, doneToday, tomorrow, newAvailable, memoryRows, tomorrowReturning] = await Promise.all([
      // takror — eng past R birinchi; ma'no bo'yicha birinchi nusxa
      progressQb()
        .andWhere('p.fsrs_last_at IS NOT NULL')
        .andWhere('p.next_review_at < :tomorrowStart', { tomorrowStart })
        .select('p.pair_id', 'pairId')
        .addSelect('p.next_review_at', 'nextReviewAt')
        .addSelect(`${MEANING_KEY_SQL()}`, 'mk')
        .addSelect('vocab_recall(p.fsrs_stability, p.fsrs_last_at, now())', 'recall')
        .orderBy('recall', 'ASC')
        .addOrderBy('p.next_review_at', 'ASC')
        .getRawMany<{ pairId: string; nextReviewAt: Date; mk: string; recall: number }>(),
      countMeanings(progressQb().andWhere('p.last_reviewed_at >= :todayStart', { todayStart })),
      countMeanings(
        progressQb().andWhere('p.next_review_at >= :tomorrowStart AND p.next_review_at < :dayAfter', {
          tomorrowStart,
          dayAfter,
        }),
      ),
      newQb()
        .select(`COUNT(DISTINCT ${MEANING_KEY_SQL()})::int`, 'n')
        .getRawOne<{ n: number }>()
        .then((r) => Number(r?.n ?? 0)),
      // «So'zlaringiz xotirada»: S guruhlari [<2, <5, <14, <45, 45+ kun] (eski 5 pog'ona o'rnida)
      progressQb()
        .andWhere('p.fsrs_stability IS NOT NULL')
        .select(
          `CASE WHEN p.fsrs_stability < 2 THEN 0 WHEN p.fsrs_stability < 5 THEN 1 WHEN p.fsrs_stability < 14 THEN 2 WHEN p.fsrs_stability < 45 THEN 3 ELSE 4 END`,
          'step',
        )
        .addSelect(`COUNT(DISTINCT ${MEANING_KEY_SQL()})::int`, 'cnt')
        .groupBy('step')
        .getRawMany<{ step: number; cnt: number }>(),
      // bugun xato bilan baholangan — ertaga qaytadi
      countMeanings(
        progressQb()
          .andWhere('p.fsrs_last_at >= :todayStart', { todayStart })
          .andWhere('p.fsrs_last_grade = 1'),
      ),
    ]);
    const memory = [0, 0, 0, 0, 0];
    for (const r of memoryRows) memory[Math.min(4, Math.max(0, Number(r.step)))] += Number(r.cnt);

    // ma'no bo'yicha bitta
    const seenMk = new Set<string>();
    const due = dueRows.filter((d) => (seenMk.has(d.mk) ? false : (seenMk.add(d.mk), true)));

    // aralash: takror ≈70%, yangi ≈30% (biri yetmasa — ikkinchisidan)
    const newWanted = Math.min(newAvailable, Math.max(Math.round(cap * 0.3), cap - due.length));
    const dueTake = Math.min(due.length, cap - newWanted);
    const newTake = Math.min(newAvailable, cap - dueTake);

    const newPairs = newTake
      ? await newQb()
          .addSelect('CASE WHEN p.seen_at IS NULL THEN 1 ELSE 0 END', 'seen_rank')
          .orderBy('seen_rank', 'ASC')
          .addOrderBy('les.orderIndex', 'ASC')
          .addOrderBy('src.orderIndex', 'ASC')
          .limit(newTake * 2) // nusxalar (bir ma'no ikki darsda) uchun zaxira
          .getMany()
      : [];
    const dueIds = due.slice(0, dueTake).map((d) => d.pairId);
    const duePairs = dueIds.length
      ? await this.pairRepo.find({ where: { id: In(dueIds) }, relations: ['vocabulary', 'translation'] })
      : [];
    const dueMap = new Map(duePairs.map((p) => [p.id, p]));
    const overdueSet = new Set(due.filter((d) => new Date(d.nextReviewAt) < todayStart).map((d) => d.pairId));

    const dueItems: { pair: VocabularyRelation; kind: 'overdue' | 'due' | 'new' }[] = [];
    for (const id of dueIds) {
      const pair = dueMap.get(id);
      if (pair) dueItems.push({ pair, kind: overdueSet.has(id) ? 'overdue' : 'due' });
    }
    const newItems: { pair: VocabularyRelation; kind: 'new' }[] = [];
    for (const pair of newPairs) {
      if (newItems.length >= newTake) break;
      const mk = meaningKey(pair.vocabulary.word, pair.translation.word);
      if (seenMk.has(mk)) continue;
      seenMk.add(mk);
      newItems.push({ pair, kind: 'new' });
    }
    // bir tekis aralashtirish: har takrordan keyin kerakli ulushda yangi so'z
    const items: { pair: VocabularyRelation; kind: 'overdue' | 'due' | 'new' }[] = [];
    const total = dueItems.length + newItems.length;
    let di = 0;
    let ni = 0;
    for (let k = 0; k < total; k++) {
      const wantNew = ni < newItems.length && (di >= dueItems.length || (ni + 1) / (k + 1) <= newItems.length / total);
      if (wantNew) items.push(newItems[ni++]);
      else items.push(dueItems[di++]);
    }

    const dueCount = due.length;
    const remaining = dueCount + newAvailable;
    return {
      items,
      summary: {
        /** hammasi: takror + yangi (chegarasiz) */
        remaining,
        done: doneToday,
        total: doneToday + remaining,
        /** vaqti kelgan takrorlar (hammasi, navbatga olinmaganlari ham) */
        review: dueCount,
        overdue: due.filter((d) => new Date(d.nextReviewAt) < todayStart).length,
        dueToday: due.filter((d) => new Date(d.nextReviewAt) >= todayStart).length,
        /** hali o'rganilmagan so'zlar (yetib kelgan darslar) */
        new: newAvailable,
        newAvailable,
        tomorrow,
        /** taxminiy vaqt (~10 s karta) */
        minutes: Math.ceil((remaining * 10) / 60),
        /** eski ilova maydonlari — chegara yo'q (2026-12-20), shu so'rovdagi son */
        dailyMax: items.length,
        newMax: newItems.length,
        /** S guruhlari bo'yicha so'zlar: [< 2 kun, < 5, < 14, < 45, 45+] */
        memory,
        /** bugun xato bilan baholangan — ertaga qaytadi */
        tomorrowReturning,
      },
    };
  }

  /** Lenta so'zlari (scope bo'yicha) */
  private async scopeWords(
    userId: string,
    scope: ScopeKind,
  ): Promise<LearnWord[]> {
    if (scope.kind === 'chunk') {
      await this.assertLesson(userId, scope.lessonId);
      const pairs = await this.loadPairs(userId, { lessonId: scope.lessonId });
      const range = chunkRanges(pairs.length).find((r) => r.n === scope.n);
      if (!range) throw new NotFoundException("Bo'lak topilmadi");
      return this.toWords(userId, pairs, range.start, range.end);
    }
    if (scope.kind === 'saved') {
      const saved = await this.savedRepo.find({
        where: { userId },
        order: { createdAt: 'DESC' },
      });
      if (!saved.length) return [];
      const pairs = await this.loadPairs(userId, {
        pairIds: saved.map((s) => s.pairId),
      });
      const order = new Map(saved.map((s, i) => [s.pairId, i]));
      pairs.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      return this.toWords(userId, pairs);
    }
    // O'sish nuqtalari = «Qiyin» (vocab_mem_hard — isGrowth/wordMemory ning SQL nusxasi): FAQAT shu so'zlar id'si
    // olinadi; ilgari yetib kelgan darslarning hamma so'zi yuklanib JS'da filtrlanardi.
    const growthIds: { pair_id: string }[] = await this.progressRepo.query(
      `SELECT pair_id FROM user_vocabulary_progress
        WHERE user_id = $1 AND vocab_mem_hard(fsrs_stability, fsrs_last_at, fsrs_last_grade, now())`,
      [userId],
    );
    if (!growthIds.length) return [];
    const pairs = await this.loadPairs(userId, {
      ...(scope.kind === 'lessonGrowth' ? { lessonId: scope.lessonId } : {}),
      pairIds: growthIds.map((r) => r.pair_id),
    });
    return this.toWords(userId, pairs);
  }

  /** «O'sish nuqtalari» = «Qiyin» so'zlar (yagona qoida: memory/vocab-memory.ts → wordMemory) */
  private isGrowth(p: UserVocabularyProgress | undefined): boolean {
    return !!p && wordMemory(p).label === 'hard';
  }

  /** Juftliklar: yetib kelgan darslar + o'quvchining lug'at to'plami, dars va so'z tartibida */
  private async loadPairs(
    userId: string,
    f: { lessonId?: string; pairIds?: string[]; anyLesson?: boolean },
  ): Promise<VocabularyRelation[]> {
    const qb: SelectQueryBuilder<VocabularyRelation> = this.pairRepo
      .createQueryBuilder('r')
      .innerJoinAndSelect('r.vocabulary', 'src')
      .innerJoinAndSelect('r.translation', 'trg')
      .leftJoinAndSelect('r.category', 'cat')
      .leftJoin('src.lesson', 'les')
      .where('src.lang = :lang', { lang: 'en' })
      .andWhere('vocab_visible(:vsUser, src.lesson_id, src.set_no)', {
        vsUser: userId,
      });
    if (f.lessonId)
      qb.andWhere('src.lesson_id = :lessonId', { lessonId: f.lessonId });
    if (f.pairIds) {
      if (!f.pairIds.length) return [];
      qb.andWhere('r.id IN (:...pairIds)', { pairIds: f.pairIds });
    }
    // To'plam lentasi: o'tilmagan darslardagi so'zlar ham ochiq (Mehriddin, 2026-12-09)
    const reached = f.anyLesson ? null : await this.reachedSql(userId);
    if (reached) qb.andWhere(reached[0], reached[1]);
    return qb
      .orderBy('les.orderIndex', 'ASC')
      .addOrderBy('src.orderIndex', 'ASC')
      .getMany();
  }

  private async reachedSql(
    userId: string,
  ): Promise<[string, Record<string, unknown>] | null> {
    const reached = await this.lessonGating.getReachedLessonIds(userId);
    if (!reached) return null;
    if (!reached.size) return ['1 = 0', {}];
    return [
      'src.lesson_id IN (:...reachedLessonIds)',
      { reachedLessonIds: [...reached] },
    ];
  }

  /** Dars mavjud va talaba unga yetib kelgan */
  private async assertLesson(
    userId: string,
    lessonId: string,
  ): Promise<Lesson> {
    const lesson = await this.lessonRepo.findOne({
      where: { id: lessonId },
      relations: ['unit'],
    });
    if (!lesson) throw new NotFoundException('Dars topilmadi');
    const reached = await this.lessonGating.getReachedLessonIds(userId);
    if (reached && !reached.has(lessonId)) {
      throw new ForbiddenException({
        code: 'LESSON_LOCKED',
        message: 'Bu dars hali ochilmagan',
      });
    }
    return lesson;
  }

  private lessonInfo(l: Lesson) {
    return {
      id: l.id,
      name: l.lessonName,
      orderIndex: l.orderIndex,
      unit: l.unit ? { number: l.unit.number, title: l.unit.title } : null,
    };
  }

  private async lessonWordCounts(
    userId: string,
    lessonIds: string[],
  ): Promise<Map<string, number>> {
    const rows = await this.pairRepo
      .createQueryBuilder('r')
      .innerJoin('r.vocabulary', 'src')
      .select('src.lesson_id', 'lessonId')
      .addSelect('COUNT(*)::int', 'cnt')
      .where('src.lesson_id IN (:...lessonIds)', { lessonIds })
      .andWhere('src.lang = :lang', { lang: 'en' })
      .andWhere('vocab_visible(:vsUser, src.lesson_id, src.set_no)', {
        vsUser: userId,
      })
      .groupBy('src.lesson_id')
      .getRawMany<{ lessonId: string; cnt: number }>();
    return new Map(rows.map((r) => [r.lessonId, Number(r.cnt)]));
  }

  private async progressMap(
    userId: string,
    pairIds: string[],
  ): Promise<Map<string, UserVocabularyProgress>> {
    if (!pairIds.length) return new Map();
    const list = await this.progressRepo.find({
      where: { userId, pairId: In(pairIds) },
    });
    return new Map(list.map((p) => [p.pairId, p]));
  }

  /**
   * Juftliklarni ilova kartasiga aylantiradi: misol, holat, saqlangan, izohlar soni.
   * `rich` (standart) — yana to'plam, boshqa ma'nolar, sinonim/antonim va eng yaxshi izoh
   * (har biri bitta so'rov); katta ro'yxatlarda (Lug'at qidiruvi) o'chiriladi.
   */
  private async toWords(
    userId: string,
    pairs: VocabularyRelation[],
    start = 0,
    end?: number,
    rich = true,
  ): Promise<LearnWord[]> {
    // dars ichidagi tartib raqami (bo'lak kesilishidan oldin)
    const indexInLesson = new Map<string, number>();
    const perLesson = new Map<string, number>();
    for (const p of pairs) {
      const key = p.vocabulary.lessonId ?? '-';
      const i = perLesson.get(key) ?? 0;
      indexInLesson.set(p.id, i);
      perLesson.set(key, i + 1);
    }
    const list = pairs.slice(start, end ?? pairs.length);
    if (!list.length) return [];
    const ids = list.map((p) => p.id);
    const keys = [...new Set(list.map((p) => commentKey(p.vocabulary.word)))];
    const cards = list.map((p) => ({ word: p.vocabulary.word, translation: p.translation.word }));
    const [examples, progress, saved, comments, refs, tops] = await Promise.all([
      this.exampleRepo.find({ where: { pairId: In(ids) }, order: { orderIndex: 'ASC' } }),
      this.progressMap(userId, ids),
      this.savedRepo.find({ where: { userId, pairId: In(ids) }, select: { pairId: true } }),
      this.commentRepo
        .createQueryBuilder('c')
        .select('c.word_key', 'key')
        .addSelect('COUNT(*)::int', 'cnt')
        .where('c.word_key IN (:...keys)', { keys })
        .andWhere('c.status = :st', { st: 'active' })
        .groupBy('c.word_key')
        .getRawMany<{ key: string; cnt: number }>(),
      rich ? this.meaningRefs(userId, cards) : null,
      rich ? this.comments.topForCards(cards) : null,
    ]);
    const exMap = new Map<string, VocabularyExample>();
    for (const e of examples) if (!exMap.has(e.pairId)) exMap.set(e.pairId, e);
    const savedSet = new Set(saved.map((s) => s.pairId));
    const commentMap = new Map(comments.map((c) => [c.key, Number(c.cnt)]));
    return list.map((p) => {
      const pr = progress.get(p.id);
      const ex = exMap.get(p.id);
      const mk = meaningKey(p.vocabulary.word, p.translation.word);
      const c = p.category;
      return {
        pairId: p.id,
        word: p.vocabulary.word,
        translation: p.translation.word,
        ipa: p.vocabulary.ipa ?? null,
        // turkum va rasm — ma'noniki, bo'lmasa so'zniki
        pos: p.pos ?? p.vocabulary.pos ?? null,
        imageUrl: p.imageUrl ?? p.vocabulary.imageUrl ?? null,
        voiceFileId: p.vocabulary.voiceFileId ?? null,
        lessonId: p.vocabulary.lessonId ?? null,
        index: indexInLesson.get(p.id) ?? 0,
        example: ex
          ? { englishText: ex.englishText, uzbekText: ex.uzbekText ?? null, highlightWord: ex.highlightWord ?? null }
          : null,
        status: pr?.status ?? VocabStatus.new,
        seen: !!pr?.seenAt,
        saved: savedSet.has(p.id),
        commentsCount: commentMap.get(commentKey(p.vocabulary.word)) ?? 0,
        attempts: pr?.attempts ?? 0,
        wrongAttempts: pr?.wrongAttempts ?? 0,
        srsStep: pr?.srsStep ?? 0,
        nextReviewAt: pr?.nextReviewAt ? new Date(pr.nextReviewAt).toISOString() : null,
        // Eski yozuvlarda last_attempt_at yo'q — takror vaqti yoki yozuv yangilangan payt
        lastAttemptAt: lastAttemptIso(pr),
        memory: wordMemory(pr),
        // Barcha o'quvchilar bo'yicha urinishlar — `vocabulary_relations` da tayyor turadi
        // (bumpPairStats har javobda yangilaydi), user_vocabulary_progress SUM qilinmaydi.
        globalAttempts: Number(p.attempts ?? 0),
        globalWrongAttempts: Number(p.wrongAttempts ?? 0),
        collocations: p.collocations ?? [],
        category: c ? { id: c.id, name: c.name, icon: c.icon, color: c.color, imageUrl: c.imageUrl } : null,
        otherMeanings: refs?.others.get(mk) ?? [],
        links: refs?.links.get(mk) ?? [],
        topComment: tops?.get(mk) ?? null,
      };
    });
  }

  /**
   * Kartalar uchun boshqa ma'nolar va sinonim/antonim (2026-12-09). Faqat o'quvchiga KO'RINADIGAN
   * ma'nolar: uning lug'at to'plami (`vocab_visible`) va yetib kelgan darslari — 3-darsdagi talaba
   * 20-darsdagi ma'noni ko'rmaydi, 20-darsga yetgach takrorlashda hammasi ochiladi.
   * Har ma'no kaliti bo'yicha eng oldingi dars nusxasi olinadi. Ikki so'rov (bog'lanishlar + ma'nolar).
   */
  private async meaningRefs(userId: string, cards: { word: string; translation: string }[]) {
    const others = new Map<string, LearnRef[]>();
    const links = new Map<string, (LearnRef & { kind: VocabLinkKind })[]>();
    const selfKeys = [...new Set(cards.map((c) => meaningKey(c.word, c.translation)))];
    const wordKeys = [...new Set(cards.map((c) => commentKey(c.word)))];
    if (!selfKeys.length) return { others, links };

    const linkRows: { a_key: string; b_key: string; kind: VocabLinkKind }[] = await this.pairRepo.manager.query(
      `SELECT a_key, b_key, kind FROM vocabulary_meaning_links WHERE a_key = ANY($1::text[]) OR b_key = ANY($1::text[])`,
      [selfKeys],
    );
    const linkKeys = [...new Set(linkRows.flatMap((l) => [l.a_key, l.b_key]))];
    const reached = await this.lessonGating.getReachedLessonIds(userId);
    if (reached && !reached.size) return { others, links };

    const rows: any[] = await this.pairRepo.manager.query(
      `SELECT DISTINCT ON (x.mk) x.* FROM (
         SELECT ${MEANING_KEY_SQL()} AS mk, regexp_replace(lower(trim(src.word)), '\\s+', ' ', 'g') AS wk,
                r.id AS pair_id, src.word, trg.word AS translation, src.ipa, src.voice_file_id, src.lesson_id,
                CASE WHEN u.number IS NULL THEN l.order_index::text ELSE u.number::text || '.' || l.order_index::text END AS code,
                u.number AS u_no, l.order_index AS l_no, src.order_index AS s_no,
                uvp.attempts AS my_attempts, uvp.wrong_attempts AS my_wrong,
                uvp.fsrs_stability, uvp.fsrs_last_at, uvp.fsrs_last_grade, uvp.next_review_at
           FROM vocabulary_relations r
           JOIN vocabularys src ON src.id = r.vocabulary_id AND src.lang = 'en'
           JOIN vocabularys trg ON trg.id = r.translation_id
           JOIN lessons l ON l.id = src.lesson_id
           LEFT JOIN units u ON u.id = l.unit_id
           LEFT JOIN user_vocabulary_progress uvp ON uvp.pair_id = r.id AND uvp.user_id = $1
          WHERE vocab_visible($1, src.lesson_id, src.set_no)
            AND ($4::uuid[] IS NULL OR src.lesson_id = ANY($4::uuid[]))
            AND (regexp_replace(lower(trim(src.word)), '\\s+', ' ', 'g') = ANY($2::text[])
                 OR ${MEANING_KEY_SQL()} = ANY($3::text[]))
       ) x
       ORDER BY x.mk, x.u_no NULLS LAST, x.l_no, x.s_no`,
      [userId, wordKeys, linkKeys, reached ? [...reached] : null],
    );
    const refOf = (r: any): LearnRef => {
      return {
        pairId: r.pair_id,
        word: r.word,
        translation: r.translation,
        ipa: r.ipa ?? null,
        voiceFileId: r.voice_file_id ?? null,
        lessonId: r.lesson_id ?? null,
        lessonCode: r.code ?? null,
        // mustahkamlik (yagona qoida: wordMemory)
        pct: memOf(r).pct,
      };
    };
    const byKey = new Map<string, any>(rows.map((r) => [r.mk, r]));
    const order = (r: any) => [Number(r.u_no ?? 1e9), Number(r.l_no ?? 0), Number(r.s_no ?? 0)];
    const cmp = (a: any, b: any) => {
      const x = order(a), y = order(b);
      return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    };
    for (const self of selfKeys) {
      const wk = self.slice(0, self.indexOf('|'));
      others.set(self, rows.filter((r) => r.wk === wk && r.mk !== self).sort(cmp).map(refOf));
      const mine = linkRows
        .filter((l) => l.a_key === self || l.b_key === self)
        .map((l) => ({ kind: l.kind, r: byKey.get(l.a_key === self ? l.b_key : l.a_key) }))
        .filter((l) => !!l.r)
        .sort((a, b) => (a.kind === b.kind ? cmp(a.r, b.r) : a.kind === 'syn' ? -1 : 1));
      links.set(self, mine.map((l) => ({ ...refOf(l.r), kind: l.kind })));
    }
    return { others, links };
  }

  // ─── To'plam sahifasi (YouTube Shorts kanali kabi) ─────────────────────────

  /**
   * GET /vocabulary/collections/:categoryId — to'plam boshi (belgi, nom, so'zlar soni, nechta darsdan,
   * nechtasini bilasiz) va so'zlar to'ri. O'quvchi hali yetib kelmagan darsdagi so'zlar ham OCHIQ
   * (Mehriddin, 2026-12-09) — `lessonCode` faqat ma'lumot uchun.
   * Bir ma'no bir marta (eng oldingi dars nusxasi; o'quvchining o'z to'plamidagisi afzal).
   */
  async getCollection(userId: string, categoryId: string) {
    const [cat] = await this.pairRepo.manager.query(
      `SELECT id, name, icon, color, image_url FROM vocabulary_categories WHERE id = $1`,
      [categoryId],
    );
    if (!cat) throw new NotFoundException("To'plam topilmadi");
    const reached = await this.lessonGating.getReachedLessonIds(userId);
    const rows: any[] = await this.pairRepo.manager.query(
      `SELECT DISTINCT ON (x.mk) x.* FROM (
         SELECT ${MEANING_KEY_SQL()} AS mk, r.id AS pair_id, src.word, trg.word AS translation,
                COALESCE(r.image_url, src.image_url) AS image_url, src.lesson_id,
                CASE WHEN u.number IS NULL THEN l.order_index::text ELSE u.number::text || '.' || l.order_index::text END AS code,
                u.number AS u_no, l.order_index AS l_no, src.order_index AS s_no,
                ($3::uuid[] IS NULL OR src.lesson_id = ANY($3::uuid[])) AS open,
                uvp.status, uvp.attempts AS my_attempts, uvp.wrong_attempts AS my_wrong,
                uvp.fsrs_stability, uvp.fsrs_last_at, uvp.fsrs_last_grade, uvp.next_review_at
           FROM vocabulary_relations r
           JOIN vocabularys src ON src.id = r.vocabulary_id AND src.lang = 'en'
           JOIN vocabularys trg ON trg.id = r.translation_id
           JOIN lessons l ON l.id = src.lesson_id
           LEFT JOIN units u ON u.id = l.unit_id
           LEFT JOIN user_vocabulary_progress uvp ON uvp.pair_id = r.id AND uvp.user_id = $1
          WHERE r.category_id = $2 AND vocab_visible($1, src.lesson_id, src.set_no)
       ) x
       ORDER BY x.mk, x.open DESC, x.u_no NULLS LAST, x.l_no, x.s_no`,
      [userId, categoryId, reached ? [...reached] : null],
    );
    rows.sort((a, b) => Number(a.u_no ?? 1e9) - Number(b.u_no ?? 1e9) || Number(a.l_no) - Number(b.l_no) || Number(a.s_no) - Number(b.s_no));
    const items = rows.map((r) => {
      const m = memOf(r);
      return {
        pairId: r.pair_id,
        word: r.word,
        translation: r.translation,
        imageUrl: r.image_url ?? null,
        lessonCode: r.code ?? null,
        status: (r.status as VocabStatus | null) ?? VocabStatus.new,
        /** mustahkamlik (wordMemory) */
        pct: m.pct,
        memory: m,
        /** «Bilaman» — mustahkam (coinli sinov) yoki wordMemory «known» */
        known: r.status === VocabStatus.mastered || m.label === 'known',
        /** «Qiyin» — wordMemory «hard» */
        hard: m.label === 'hard',
      };
    });
    return {
      category: { id: cat.id, name: cat.name, icon: cat.icon, color: cat.color, imageUrl: cat.image_url },
      total: items.length,
      lessons: new Set(rows.map((r) => r.lesson_id)).size,
      known: items.filter((i) => i.known).length,
      items,
    };
  }

  /**
   * GET /vocabulary/cards?ids= — bir nechta karta (bog'langan karta, To'plam lentasi).
   * Faqat o'quvchiga ko'rinadigan juftliklar qaytadi (qolganlari tashlanadi), so'rovdagi tartibda.
   */
  async getCards(userId: string, pairIds: string[], categoryId?: string) {
    const ids = [...new Set(pairIds)].slice(0, 100);
    // To'plam lentasida — shu to'plamdagi so'zlar o'tilmagan darsdan bo'lsa ham ochiladi
    const pairs = (
      await this.loadPairs(userId, { pairIds: ids, anyLesson: !!categoryId })
    ).filter((p) => !categoryId || p.categoryId === categoryId);
    const pos = new Map(ids.map((id, i) => [id, i]));
    pairs.sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
    return { words: await this.toWords(userId, pairs) };
  }
}
