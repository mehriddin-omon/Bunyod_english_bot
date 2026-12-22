import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { VocabularyRelation } from 'src/common/core/entitys/vocabulary-relation.entity';
import {
  UserVocabularyProgress,
  VocabStatus,
} from 'src/common/core/entitys/user-vocabulary-progress.entity';
import {
  PracticeMode,
  VocabularyPracticeLog,
} from 'src/common/core/entitys/vocabulary-practice-log.entity';
import { applyAnswer } from './vocab-memory';

export interface VocabAnswer {
  pairId: string;
  correct: boolean;
  mode: PracticeMode;
}

export interface RecordOptions {
  now?: Date;
  sessionId?: string | null;
  /** Lug'at tabidagi takror javobi — `last_reviewed_at` (bugun takrorlanganlar sanog'i) yoziladi */
  markReviewed?: boolean;
  /**
   * Holat qoidasi (standart: new → learning; mustahkam tushirilmaydi).
   * Coinli sinov o'z qoidasini beradi: to'g'ri → mastered, xato → learning.
   */
  status?: (current: VocabStatus, correct: boolean) => VocabStatus;
}

export interface RecordResult {
  /** yozilgan holatlar (pairId → progress) */
  progress: Map<string, UserVocabularyProgress>;
  /** shu so'rovda baholangan (kunning birinchi javobi bo'lgan) so'zlar */
  graded: Set<string>;
  /** so'rovdan oldin hali hech baholanmagan (yangi) so'zlar */
  wasNew: Set<string>;
}

const defaultStatus = (cur: VocabStatus) =>
  cur === VocabStatus.mastered ? VocabStatus.mastered : VocabStatus.learning;

/**
 * LUG'AT JAVOBINI YOZISHNING YAGONA JOYI (2026-12-20).
 *
 * Ilgari 5 ta yo'l (Testlash lentasi, Shorts mashqi, takror «Esladim», eski mashq sessiyasi, coinli sinov)
 * har biri o'z qoidasi bilan urinish/xato/pog'ona/takror sanasini yozardi va bir-biriga zid edi.
 * Endi hammasi shu funksiyadan o'tadi:
 *   - urinish/xato hisoblagichlari, `last_attempt_at`;
 *   - FSRS xotira holati — kuniga bitta baho (`applyAnswer`, memory/vocab-memory.ts);
 *   - log (o'quvchi, vaqt, `graded`), juftlikning umumiy statistikasi (teacher «Urinish»/«Qiyinlik»);
 *   - bitta upsert (CLAUDE.md «LUG'AT YUKLAMASI»: repo.save([...]) emas).
 * Javoblar berilgan tartibda qo'llanadi.
 */
@Injectable()
export class VocabAnswerService {
  constructor(
    @InjectRepository(VocabularyRelation)
    private readonly pairRepo: Repository<VocabularyRelation>,
    @InjectRepository(UserVocabularyProgress)
    private readonly progressRepo: Repository<UserVocabularyProgress>,
    @InjectRepository(VocabularyPracticeLog)
    private readonly logRepo: Repository<VocabularyPracticeLog>,
  ) {}

  async record(
    userId: string,
    answers: VocabAnswer[],
    opts: RecordOptions = {},
  ): Promise<RecordResult> {
    const now = opts.now ?? new Date();
    const statusOf = opts.status ?? defaultStatus;
    const result: RecordResult = {
      progress: new Map(),
      graded: new Set(),
      wasNew: new Set(),
    };
    const list = answers.filter((a) => a && a.pairId);
    if (!list.length) return result;

    const ids = [...new Set(list.map((a) => a.pairId))];
    const valid = new Set(
      (
        await this.pairRepo.find({
          where: { id: In(ids) },
          select: { id: true },
        })
      ).map((p) => p.id),
    );
    if (!valid.size) return result;
    const existing = await this.progressRepo.find({
      where: { userId, pairId: In([...valid]) },
    });
    const map = result.progress;
    for (const p of existing) map.set(p.pairId, p);
    for (const id of valid) if (!map.get(id)?.fsrsLastAt) result.wasNew.add(id);

    const logs: Partial<VocabularyPracticeLog>[] = [];
    const stats = new Map<
      string,
      { a: number; w: number; ra: number; rw: number }
    >();

    for (const a of list) {
      if (!valid.has(a.pairId)) continue;
      let p = map.get(a.pairId);
      if (!p) {
        p = this.newProgress(userId, a.pairId);
        map.set(a.pairId, p);
      }
      const correct = !!a.correct;
      p.attempts += 1;
      p.lastAttemptAt = now;
      if (!correct) {
        p.wrongAttempts += 1;
        p.growthCleared = false;
      }
      const { graded } = applyAnswer(p, correct, now);
      if (graded) result.graded.add(a.pairId);
      if (opts.markReviewed) p.lastReviewedAt = now;
      p.status = statusOf(p.status, correct);

      logs.push({
        sessionId: opts.sessionId ?? null,
        pairId: a.pairId,
        mode: a.mode ?? 'typing',
        correct,
        userId,
        createdAt: now,
        graded,
      });
      const s = stats.get(a.pairId) ?? { a: 0, w: 0, ra: 0, rw: 0 };
      s.a += 1;
      if (!correct) s.w += 1;
      if (graded) {
        s.ra += 1;
        if (!correct) s.rw += 1;
      }
      stats.set(a.pairId, s);
    }

    await Promise.all([
      this.saveProgress([...map.values()]),
      logs.length ? this.logRepo.insert(logs) : null,
      this.bumpPairStats(stats),
    ]);
    return result;
  }

  newProgress(userId: string, pairId: string): UserVocabularyProgress {
    return this.progressRepo.create({
      userId,
      pairId,
      status: VocabStatus.new,
      attempts: 0,
      wrongAttempts: 0,
      srsStep: 0,
      seenAt: null,
      lastReviewedAt: null,
      lastAttemptAt: null,
      growthCleared: false,
      nextReviewAt: null,
      fsrsStability: null,
      fsrsDifficulty: null,
      fsrsLastAt: null,
      fsrsLastGrade: null,
    });
  }

  /**
   * So'z progressini BITTA `INSERT … ON CONFLICT (user_id, pair_id) DO UPDATE` bilan yozadi.
   * (`repo.save([...])` har yozuv uchun SELECT + INSERT/UPDATE qilardi; parallel so'rovda unique xatosi.)
   */
  async saveProgress(list: UserVocabularyProgress[]) {
    if (!list.length) return;
    // bir so'rovda bitta juftlik bir marta (ON CONFLICT bir qatorni ikki marta yangilay olmaydi)
    const uniq = [...new Map(list.map((p) => [p.pairId, p])).values()];
    await this.progressRepo.upsert(
      uniq.map((p) => ({
        userId: p.userId,
        pairId: p.pairId,
        status: p.status,
        attempts: p.attempts,
        wrongAttempts: p.wrongAttempts,
        nextReviewAt: p.nextReviewAt,
        srsStep: p.srsStep,
        seenAt: p.seenAt,
        lastReviewedAt: p.lastReviewedAt,
        lastAttemptAt: p.lastAttemptAt,
        growthCleared: p.growthCleared,
        fsrsStability: p.fsrsStability,
        fsrsDifficulty: p.fsrsDifficulty,
        fsrsLastAt: p.fsrsLastAt,
        fsrsLastGrade: p.fsrsLastGrade,
      })),
      {
        conflictPaths: ['userId', 'pairId'],
        skipUpdateIfNoValuesChanged: false,
      },
    );
  }

  /**
   * Juftlikning umumiy statistikasi (teacher «Urinish» / «Qiyinlik»). BITTA so'rov, id tartibida
   * (ikki parallel so'rov qatorlarni bir xil tartibda qulflaydi — deadlock yo'q).
   * `recall_*` — faqat baholangan (kunning birinchi) javoblar.
   */
  private async bumpPairStats(
    stats: Map<string, { a: number; w: number; ra: number; rw: number }>,
  ) {
    const rows = [...stats]
      .filter(([, v]) => v.a > 0)
      .sort(([x], [y]) => (x < y ? -1 : 1));
    if (!rows.length) return;
    await this.pairRepo.query(
      `UPDATE vocabulary_relations r
          SET attempts = r.attempts + v.a,
              wrong_attempts = r.wrong_attempts + v.w,
              difficulty = (r.wrong_attempts + v.w)::float / GREATEST(r.attempts + v.a, 1),
              recall_attempts = r.recall_attempts + v.ra,
              recall_wrong = r.recall_wrong + v.rw
         FROM (SELECT unnest($1::uuid[]) AS id, unnest($2::int[]) AS a, unnest($3::int[]) AS w,
                      unnest($4::int[]) AS ra, unnest($5::int[]) AS rw) v
        WHERE r.id = v.id`,
      [
        rows.map(([id]) => id),
        rows.map(([, v]) => v.a),
        rows.map(([, v]) => v.w),
        rows.map(([, v]) => v.ra),
        rows.map(([, v]) => v.rw),
      ],
    );
  }
}
