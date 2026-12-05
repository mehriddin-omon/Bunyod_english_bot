import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import {
  ManguMatch,
  ManguStatus,
  ManguVocabType,
} from 'src/common/core/entitys/mangu-match.entity';
import { XpService } from '../gamification/xp.service';
import { XpSource } from 'src/common/utils/enum';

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

/**
 * MANGU — o'yin logikasi (2026-11).
 *
 * `MANGU bellashuvi tayyorgarlik` (invite · link · random) qabul qilinishi bilan
 * BIR ta so'rov `start()` chaqiradi: savollar birinchi chaqiruvda atomik yoziladi,
 * ikkala o'yinchi bir xil ro'yxatni ko'radi (aldab bo'lmaydi).
 *
 * Har o'yinchi o'z tezligida javob beradi. Javob tekshirilgach:
 *   - to'g'ri → +1 coin (`XpSource.mangu`, `reference_key = mangu:<id>:p<n>:q<idx>`),
 *   - o'yinchi indeksi oshadi.
 * Ikkala indeks `wordCount` ga teng bo'lsa → `finished` va g'olib aniqlanadi (+5 coin).
 */
@Injectable()
export class ManguGameService {
  constructor(
    @InjectRepository(ManguMatch) private readonly matches: Repository<ManguMatch>,
    private readonly xp: XpService,
    private readonly ds: DataSource,
  ) {}

  /** POST /mangu/matches/:id/start — savollarni atomik yaratish */
  async startMatch(userId: string, matchId: string) {
    const m = await this.matches.findOne({ where: { id: matchId } });
    if (!m) throw new NotFoundException();
    if (m.player1Id !== userId && m.player2Id !== userId) throw new ForbiddenException();
    if (
      m.status === ManguStatus.finished ||
      m.status === ManguStatus.canceled ||
      m.status === ManguStatus.declined ||
      m.status === ManguStatus.expired
    ) {
      throw new BadRequestException("Bellashuv tugagan");
    }
    if (!m.player2Id) throw new BadRequestException("Raqib hali qo'shilmagan");

    if (m.status === ManguStatus.accepted) {
      // Birinchi chaqiruv — savol ro'yxati tuziladi va status 'in_progress' ga o'tadi.
      const questions = await this.generateQuestions(m);
      // Atomik yangilash — ikkala tomon bir vaqtda chaqirsa bitta yozadi, ikkinchisi ko'rinishi uchun qayta o'qiydi.
      const r = await this.matches
        .createQueryBuilder()
        .update(ManguMatch)
        .set({
          questions,
          wordIds: questions.map((q) => q.wordId),
          status: ManguStatus.in_progress,
          startedAt: () => 'NOW()',
        })
        .where('id = :id AND status = :accepted', {
          id: matchId,
          accepted: ManguStatus.accepted,
        })
        .execute();
      if (!r.affected) {
        // Ikkinchi chaqiruv — birinchisi allaqachon yozgan. Qayta o'qiymiz.
      }
    }

    const fresh = await this.matches.findOne({ where: { id: matchId } });
    return this.toState(fresh!, userId);
  }

  /** GET /mangu/matches/:id/state — polling (0.8 s) */
  async getState(userId: string, matchId: string) {
    const m = await this.matches.findOne({ where: { id: matchId } });
    if (!m) throw new NotFoundException();
    if (m.player1Id !== userId && m.player2Id !== userId) throw new ForbiddenException();
    return this.toState(m, userId);
  }

  /** POST /mangu/matches/:id/answer — javob yuborish */
  async submitAnswer(
    userId: string,
    matchId: string,
    body: { idx: number; value: string; elapsedMs?: number },
  ) {
    const m = await this.matches.findOne({ where: { id: matchId } });
    if (!m) throw new NotFoundException();
    if (m.player1Id !== userId && m.player2Id !== userId) throw new ForbiddenException();
    if (m.status !== ManguStatus.in_progress) {
      throw new BadRequestException("O'yin jarayonda emas");
    }
    const isP1 = m.player1Id === userId;
    const curIdx = isP1 ? m.player1Index : m.player2Index;
    if (body.idx !== curIdx) {
      // Ilovaga tartibdan chiqib javob yuborishga yo'l qo'ymaymiz
      throw new BadRequestException("Savol tartibi mos emas");
    }
    const questions = m.questions as ManguQuestion[];
    const q = questions[body.idx];
    if (!q) throw new BadRequestException("Savol topilmadi");

    const correct = this.checkAnswer(q, body.value);

    // Javobni yozamiz
    const answers = (isP1 ? m.player1Answers : m.player2Answers) as AnswerRecord[];
    const record: AnswerRecord = {
      idx: body.idx,
      value: body.value ?? '',
      correct,
      elapsedMs: Math.max(0, Math.min(60_000, Math.floor(body.elapsedMs ?? 0))),
    };
    const nextAnswers = [...answers, record];
    const nextIndex = curIdx + 1;
    const scoreDelta = correct ? 1 : 0;

    // Atomik yangilash
    await this.matches
      .createQueryBuilder()
      .update(ManguMatch)
      .set({
        ...(isP1
          ? { player1Answers: nextAnswers, player1Index: nextIndex, player1Score: () => `player1_score + ${scoreDelta}` }
          : { player2Answers: nextAnswers, player2Index: nextIndex, player2Score: () => `player2_score + ${scoreDelta}` }),
      })
      .where('id = :id', { id: matchId })
      .execute();

    // Coin — har to'g'ri javob +1 (idempotent)
    if (correct) {
      await this.xp.award({
        userId,
        amount: 1,
        source: XpSource.mangu,
        referenceId: matchId,
        referenceKey: `mangu:${matchId}:p${isP1 ? 1 : 2}:q${body.idx}`,
      });
    }

    // Yakunlanishini tekshirib, g'olibni belgilash
    const fresh = await this.matches.findOne({ where: { id: matchId } });
    if (fresh && fresh.player1Index >= fresh.wordCount && fresh.player2Index >= fresh.wordCount && fresh.status === ManguStatus.in_progress) {
      await this.finish(fresh);
    }
    const finalM = await this.matches.findOne({ where: { id: matchId } });
    return this.toState(finalM!, userId);
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private async finish(m: ManguMatch): Promise<void> {
    let winnerId: string | null = null;
    if (m.player1Score > m.player2Score) winnerId = m.player1Id;
    else if (m.player2Score > m.player1Score) winnerId = m.player2Id;
    // durang holatida winnerId = null (bonus yo'q, hamma o'z coinini olib qoldi)

    await this.matches
      .createQueryBuilder()
      .update(ManguMatch)
      .set({
        status: ManguStatus.finished,
        winnerId,
        finishedAt: () => 'NOW()',
      })
      .where('id = :id AND status = :inProgress', {
        id: m.id,
        inProgress: ManguStatus.in_progress,
      })
      .execute();

    if (winnerId) {
      await this.xp.award({
        userId: winnerId,
        amount: 5,
        source: XpSource.mangu,
        referenceId: m.id,
        referenceKey: `mangu:${m.id}:win`,
      });
    }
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
    // So'nggi match uchun wordCount ni mavjud so'zlar soniga tushurib ketmaymiz —
    // yetmasa tanlanganidan kam chiqadi, lekin 5 tagacha pastga tushsa xatolik beramiz.
    if (out.length < 5) throw new BadRequestException("So'zlar yetarli emas");
    return out;
  }

  private buildOptions(correct: string, pool: string[]): string[] {
    const uniq = Array.from(new Set(pool.filter((p) => p && p !== correct)));
    const distractors = shuffle(uniq).slice(0, 3);
    while (distractors.length < 3) distractors.push('—');
    return shuffle([correct, ...distractors]);
  }

  private toState(m: ManguMatch, viewerId: string) {
    const isP1 = m.player1Id === viewerId;
    const myIndex = isP1 ? m.player1Index : m.player2Index;
    const foeIndex = isP1 ? m.player2Index : m.player1Index;
    const myScore = isP1 ? m.player1Score : m.player2Score;
    const foeScore = isP1 ? m.player2Score : m.player1Score;

    // Hamma javoblarsiz savollar — kelasi (yo'ldagi) savol maydoni ochilib qolmasin
    const questionsPublic: ManguQuestionPublic[] = (m.questions as ManguQuestion[]).map((q) => ({
      idx: q.idx,
      type: q.type,
      word: q.word,
      options: q.options,
      voiceFileId: q.voiceFileId,
      ipa: q.ipa,
    }));

    const myAnswers = (isP1 ? m.player1Answers : m.player2Answers) as AnswerRecord[];
    // Natija uchun to'g'ri javoblarni YAKUNDA (status=finished) beramiz, ilgari emas
    const reveal = m.status === ManguStatus.finished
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
      myIndex,
      foeIndex,
      myScore,
      foeScore,
      myAnswers,
      winnerId: m.winnerId,
      reveal,
      startedAt: m.startedAt,
      finishedAt: m.finishedAt,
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
