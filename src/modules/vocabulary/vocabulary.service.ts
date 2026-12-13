import { Injectable, NotFoundException, BadRequestException, ForbiddenException, ConflictException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, IsNull, EntityManager } from 'typeorm';
import { Vocabulary } from 'src/common/core/entitys/vocabulary.entity';
import { VocabularyRelation } from 'src/common/core/entitys/vocabulary-relation.entity';
import { VocabularyExample } from 'src/common/core/entitys/vocabulary-example.entity';
import { UserVocabularyProgress } from 'src/common/core/entitys/user-vocabulary-progress.entity';
import { Lesson } from 'src/common/core/entitys/lesson.entity';
import { VocabularyPracticeLog, PracticeMode } from 'src/common/core/entitys/vocabulary-practice-log.entity';
import { VocabularySession } from 'src/common/core/entitys/vocabulary-session.entity';
import { VocabularyStageProgress } from 'src/common/core/entitys/vocabulary-stage-progress.entity';
import { TtsService } from '../tts/tts.service';
import { VocabStatus } from 'src/common/core/entitys/user-vocabulary-progress.entity';
import { SessionFilter, SessionMode } from './dto';
import { XpService } from '../gamification/xp.service';
import { LessonScoreService } from 'src/common/services/lesson-score.service';
import { LessonGatingService } from 'src/common/services/lesson-gating.service';
import { LEARN_RULES } from './vocabulary-learn.rules';
import { PartOfSpeech } from 'src/common/utils/enum';
import { cleanCollocations, commentKey, findOrCreateCategories, meaningKey, MEANING_KEY_SQL, normCategoryName } from './vocabulary-meta.util';
import type { VocabLinkKind } from 'src/common/core/entitys/vocabulary-meaning-link.entity';

/** Bitta ma'no — teacher formasi, Excel qatori va import uchun umumiy shakl */
export interface MeaningInput {
  word: string;
  translation: string;
  ipa?: string;
  pos?: PartOfSpeech;
  exampleEn?: string;
  exampleUz?: string;
  collocations?: { en: string; uz?: string | null }[];
  category?: string;
  imageUrl?: string;
}

/** Teacher ko'radigan bog'lanish: qaysi ma'noga (eng oldingi dars nusxasi) */
export interface TeacherLink {
  id: string;
  kind: VocabLinkKind;
  key: string;
  pairId: string | null;
  word: string;
  translation: string;
  lessonId: string | null;
  lessonCode: string | null;
}

const NIL_UUID = '00000000-0000-0000-0000-000000000000';

// ── SRS constants ─────────────────────────────────────────────────────────────
const OVERDUE_MS              = 14 * 86_400_000;
const REVIEW_MS_GOOD          = 7 * 86_400_000;
const REVIEW_MS_OK            = 3 * 86_400_000;
const REVIEW_MS_FAIL          = 1 * 86_400_000;

/**
 * TAYYORLOV rejimlaridan keyingi holat.
 *
 * Qoida (2026-09): so'z "mustahkam" (mastered) holatiga FAQAT coinli sinov
 * orqali o'tadi (`VocabularyCoinTestService`). Tayyorlov rejimlari (flashcard,
 * variantli, yozib, audio, aralash) so'zni faqat `new → learning` ga o'tkazadi;
 * allaqachon mustahkam bo'lgan so'z esa tayyorlovda tushirilmaydi ham.
 *
 * Eski qoida (5 urinish, xato < 20% → mastered) bekor qilindi —
 * MASTERED_MIN_ATTEMPTS / MASTERED_MAX_ERROR_RATE endi ishlatilmaydi.
 */
/**
 * LUG'AT BOSQICHLARI (2026-09 qarori).
 *
 * Rejim tanlash (flashcard / variantli / yozib / audio / aralash) olib
 * tashlandi. Dars lug'ati 4 ta KETMA-KET bosqichda yodlanadi; har bosqich
 * dars lug'atidagi HAMMA so'zni so'raydi. Keyingi bosqich oldingisi
 * o'tilgandan keyin ochiladi (qulf serverda tekshiriladi):
 * Tartib qiyinlik bo'yicha (2026-10, 1789700000000-ReorderVocabularyStages):
 *   1 — variantli test:   80%+
 *   2 — eshitib topish:   80%+ (talaffuzi yo'q so'z variantliga tushadi)
 *   3 — karta:            oxirigacha ko'rib chiqilsa o'tildi (passPercent 0)
 *   4 — yozib yodlash:    80%+
 * Bosqich raqami `vocabulary_stage_progress.stage` da saqlanadi — tartibni
 * o'zgartirsangiz eski yozuvlarni qayta raqamlaydigan migratsiya ham kerak.
 *
 * Bosqichlar TAYYORLOV — coin bermaydi. Coin faqat "Coinli sinov"da.
 */
export const VOCAB_STAGES: { stage: number; mode: PracticeMode; passPercent: number }[] = [
  { stage: 1, mode: 'multiple_choice', passPercent: 80 },
  { stage: 2, mode: 'audio',           passPercent: 80 },
  { stage: 3, mode: 'flashcard',       passPercent: 0 },
  { stage: 4, mode: 'typing',          passPercent: 80 },
];

/** "new,learning" → ['new','learning'] (noma'lum qiymatlar tashlanadi) */
function parseStatuses(raw?: string): VocabStatus[] {
  if (!raw) return [];
  const valid = new Set<string>(Object.values(VocabStatus));
  return [...new Set(raw.split(',').map((x) => x.trim()).filter((x) => valid.has(x)))] as VocabStatus[];
}

/**
 * Tavsiya etilgan to'plam qoidasi — `getStudentStats` va `startSession`
 * dagi SQL bilan bir xil bo'lishi SHART (son, ro'yxat, test mos kelsin).
 */
/**
 * `priority` to'plamidagi guruh: 0 qiynalgan, 1 uzoq takrorlanmagan,
 * 2 bugun takrorlash, 3 yangi; hech biriga kirmasa — null. So'z birinchi
 * mos kelgan guruhga tushadi (uzoq takrorlanmagan so'z "bugun"da takrorlanmaydi).
 * `startSession` dagi CASE ifodasi bilan bir xil bo'lishi SHART.
 */
function priorityGroup(
  prog: { attempts: number; wrongAttempts: number; nextReviewAt: Date | null; status: VocabStatus } | undefined,
  nowMs: number,
): number | null {
  if (matchesPreset('hard', prog, nowMs))    return 0;
  if (matchesPreset('overdue', prog, nowMs)) return 1;
  if (matchesPreset('today', prog, nowMs))   return 2;
  if (matchesPreset('new', prog, nowMs))     return 3;
  return null;
}

function matchesPreset(
  preset: SessionFilter,
  prog: { attempts: number; wrongAttempts: number; nextReviewAt: Date | null; status: VocabStatus } | undefined,
  nowMs: number,
): boolean {
  switch (preset) {
    case 'new':     return !prog || prog.status === VocabStatus.new;
    case 'today':   return !!prog?.nextReviewAt && prog.nextReviewAt.getTime() <= nowMs;
    case 'overdue': return !!prog?.nextReviewAt && nowMs - prog.nextReviewAt.getTime() > OVERDUE_MS;
    case 'hard':    return !!prog && prog.attempts > 0 && prog.wrongAttempts > prog.attempts / 2;
    case 'priority': return priorityGroup(prog, nowMs) !== null;
    default:        return true;
  }
}

function computeVocabStatus(current: VocabStatus | undefined): VocabStatus {
  return current === VocabStatus.mastered ? VocabStatus.mastered : VocabStatus.learning;
}

@Injectable()
export class VocabularyService {
  private readonly logger = new Logger(VocabularyService.name);

  constructor(
    @InjectRepository(Vocabulary)
    private readonly wordRepo: Repository<Vocabulary>,

    @InjectRepository(VocabularyRelation)
    private readonly pairRepo: Repository<VocabularyRelation>,

    @InjectRepository(VocabularyExample)
    private readonly exampleRepo: Repository<VocabularyExample>,

    @InjectRepository(UserVocabularyProgress)
    private readonly progressRepo: Repository<UserVocabularyProgress>,

    @InjectRepository(VocabularyPracticeLog)
    private readonly logRepo: Repository<VocabularyPracticeLog>,

    @InjectRepository(VocabularySession)
    private readonly sessionRepo: Repository<VocabularySession>,

    @InjectRepository(VocabularyStageProgress)
    private readonly stageRepo: Repository<VocabularyStageProgress>,

    @InjectRepository(Lesson)
    private readonly lessonRepo: Repository<Lesson>,

    private readonly ttsService: TtsService,

    // Coin berish faqat shu servis orqali — daftarga yozilmagan XP yo'q
    private readonly xpService: XpService,

    private readonly lessonScore: LessonScoreService,

    private readonly lessonGating: LessonGatingService,
  ) {}

  /**
   * LUG'AT FAQAT YETIB KELGAN DARSLARDAN (2026-11): talaba hali ochmagan (qulfli)
   * darslar so'zlari Lug'at ro'yxati, statistikasi, yodlash va takrorlashga tushmaydi.
   * Darsga bog'lanmagan so'z ham talabaga chiqmaydi. Teacher/admin — null (cheklovsiz).
   * Qaytgan shart `src` (vocabularys) aliasi uchun: `qb.andWhere(scope[0], scope[1])`.
   */
  private async reachedLessonsWhere(
    userId: string,
    alias = 'src',
  ): Promise<[string, Record<string, unknown>] | null> {
    const reached = await this.lessonGating.getReachedLessonIds(userId);
    if (!reached) return null;
    if (!reached.size) return ['1 = 0', {}];
    return [`${alias}.lesson_id IN (:...reachedLessonIds)`, { reachedLessonIds: [...reached] }];
  }

  // ─── Teacher: word / pair CRUD ──────────────────────────────────────────────

  /**
   * Darsga bitta MA'NO qo'shish (teacher formasi). So'z darsning faol to'plamida bo'lsa o'sha so'zga
   * yangi juftlik qo'shiladi (ring = uzuk → ring = qo'ng'iroq), bo'lmasa yaratiladi. Shu so'z+tarjima
   * allaqachon bo'lsa — 409 (takror ma'no yaratilmaydi).
   */
  async addMeaning(lessonId: string | null, item: MeaningInput) {
    const lesson = lessonId ? await this.lessonRepo.findOne({ where: { id: lessonId } }) : null;
    if (lessonId && !lesson) throw new NotFoundException('Dars topilmadi');
    const res = await this.wordRepo.manager.transaction((m) => this.saveMeanings(m, lessonId, lesson?.vocabSetNo ?? 1, [item]));
    if (!res.pairIds.length) throw new ConflictException(lessonId ? "Bu ma'no darsda bor" : "Bu ma'no lug'atda bor");
    this.voiceInBackground(res.newEnWords);
    const pairId = res.pairIds[0];
    if (!lessonId) return { pairId };
    const [row] = await this.getPairsForLesson(lessonId, [pairId]);
    return row ?? { pairId };
  }

  /**
   * Ma'nolarni (so'z + tarjima juftliklarini) dars to'plamiga yozadi — bitta qoida hamma joyda:
   * - inglizcha so'z to'plamda BIR MARTA (lower(word) bo'yicha topiladi yoki yaratiladi);
   * - o'zbekcha tarjima ham bir marta; matn bo'linmaydi («chashka, finjon» — bitta ma'no);
   * - so'z+tarjima juftligi bor bo'lsa o'tkazib yuboriladi (`skipped`).
   * Turkum, rasm, kollokatsiya, to'plam va misol — juftlikniki (ma'noniki).
   */
  async saveMeanings(m: EntityManager, lessonId: string | null, setNo: number, items: MeaningInput[]) {
    const wr = m.getRepository(Vocabulary);
    const pr = m.getRepository(VocabularyRelation);
    const er = m.getRepository(VocabularyExample);
    const scope = lessonId ? { lessonId, setNo } : { lessonId: IsNull() };
    const existing = await wr.find({ where: scope as any, order: { orderIndex: 'ASC' } });
    const en = new Map<string, Vocabulary>();
    const uz = new Map<string, Vocabulary>();
    for (const w of existing) (w.lang === 'en' ? en : uz).has(commentKey(w.word)) || (w.lang === 'en' ? en : uz).set(commentKey(w.word), w);
    const pairs = existing.length
      ? await pr.find({ where: { vocabularyId: In(existing.filter((w) => w.lang === 'en').map((w) => w.id)) } })
      : [];
    const have = new Set(pairs.map((p) => `${p.vocabularyId}|${p.translationId}`));
    let order = existing.reduce((mx, w) => Math.max(mx, Number(w.orderIndex ?? 0)), 0);
    const categories = await findOrCreateCategories(m, items.map((i) => i.category ?? ''));

    const pairIds: string[] = [];
    const newEnWords: Vocabulary[] = [];
    let skipped = 0;
    for (const raw of items) {
      const word = raw.word.replace(/\s+/g, ' ').trim();
      const translation = raw.translation.replace(/\s+/g, ' ').trim();
      if (!word || !translation) { skipped++; continue; }
      let src = en.get(commentKey(word));
      if (!src) {
        src = await wr.save(wr.create({
          word, lang: 'en', ipa: raw.ipa?.trim() || null, pos: raw.pos ?? null, lessonId, setNo, orderIndex: ++order,
        }));
        en.set(commentKey(word), src);
        newEnWords.push(src);
      } else if (!src.ipa && raw.ipa?.trim()) {
        src.ipa = raw.ipa.trim();
        await wr.save(src);
      }
      let trg = uz.get(commentKey(translation));
      if (!trg) {
        trg = await wr.save(wr.create({ word: translation, lang: 'uz', ipa: null, pos: null, lessonId, setNo, orderIndex: order }));
        uz.set(commentKey(translation), trg);
      }
      const k = `${src.id}|${trg.id}`;
      if (have.has(k)) { skipped++; continue; }
      have.add(k);
      const cat = normCategoryName(raw.category ?? '');
      const pair = await pr.save(pr.create({
        vocabularyId: src.id, translationId: trg.id, attempts: 0, wrongAttempts: 0, difficulty: 0,
        pos: raw.pos ?? null,
        imageUrl: raw.imageUrl?.trim() || null,
        collocations: cleanCollocations(raw.collocations),
        categoryId: cat ? categories.get(cat.toLowerCase()) ?? null : null,
      }));
      if (raw.exampleEn?.trim()) {
        await er.save(er.create({
          pairId: pair.id, englishText: raw.exampleEn.trim(), uzbekText: raw.exampleUz?.trim() || null, highlightWord: null, orderIndex: 0,
        }));
      }
      pairIds.push(pair.id);
    }
    return { pairIds, skipped, newEnWords };
  }

  async updateWord(wordId: string, data: { word?: string; ipa?: string; pos?: string; imageUrl?: string }) {
    const word = await this.wordRepo.findOne({ where: { id: wordId } });
    if (!word) throw new NotFoundException('So\'z topilmadi');

    const wordChanged = data.word !== undefined && data.word.trim() !== word.word;

    if (data.word     !== undefined) word.word     = data.word.trim();
    // Matn o'zgardi — eski talaffuz endi boshqa so'zniki, yangisi yaratilguncha bo'sh turadi
    if (wordChanged) word.voiceFileId = null;
    if (data.ipa      !== undefined) word.ipa      = data.ipa.trim() || null;
    if (data.pos      !== undefined) word.pos      = (data.pos as any) || null;
    if (data.imageUrl !== undefined) word.imageUrl = data.imageUrl.trim() || null;
    const saved = await this.wordRepo.save(word);

    const needsTts = word.lang === 'en' && (wordChanged || !saved.voiceFileId);
    if (needsTts) this.voiceWordInBackground(saved.id, saved.word);

    return saved;
  }

  async deletePair(pairId: string) {
    const pair = await this.pairRepo.findOne({ where: { id: pairId } });
    if (!pair) throw new NotFoundException('Juft topilmadi');

    const { vocabularyId, translationId } = pair;

    await this.progressRepo.delete({ pairId });
    await this.pairRepo.remove(pair);

    // Parallel orphan-check: delete word only if it has no other pairs
    await Promise.all([
      this.pairRepo.count({ where: { vocabularyId } }).then((n) => {
        if (n === 0) return this.wordRepo.delete(vocabularyId);
      }),
      this.pairRepo.count({ where: { translationId } }).then((n) => {
        if (n === 0) return this.wordRepo.delete(translationId);
      }),
    ]);
  }

  async upsertExamples(pairId: string, examples: { englishText: string; uzbekText?: string; highlightWord?: string }[]) {
    const pair = await this.pairRepo.findOne({ where: { id: pairId } });
    if (!pair) throw new NotFoundException('Juft topilmadi');
    await this.exampleRepo.delete({ pairId });
    if (!examples.length) return [];
    const entities = examples.map((ex, i) =>
      this.exampleRepo.create({
        pairId,
        englishText: ex.englishText.trim(),
        uzbekText:   ex.uzbekText?.trim()    || null,
        highlightWord: ex.highlightWord?.trim() || null,
        orderIndex: i,
      })
    );
    return this.exampleRepo.save(entities);
  }

  // ─── Teacher: lug'atni almashtirish (yangi to'plam) ─────────────────────────

  /**
   * Darsning lug'atini yangi to'plam bilan almashtiradi — ESKI SO'ZLAR O'CHIRILMAYDI.
   *
   * 1. Lug'atda faolligi bor (so'z mashqi, bosqich yoki coinli sinov) o'quvchilar eski
   *    to'plamga mixlanadi (`user_lesson_vocab_set`): ularning progressi, coini va takrorlash
   *    vaqtlari o'zgarmaydi, dars foizi eski to'plam bo'yicha hisoblanaveradi.
   * 2. `lessons.vocab_set_no` oshadi — hali lug'atga tegmagan va yangi o'quvchilar yangi
   *    to'plam bilan davom etadi.
   * 3. Yangi so'zlar (inglizcha + tarjima) va juftliklar shu to'plamga yoziladi.
   *
   * Hammasi bitta tranzaksiyada: xato bo'lsa hech narsa o'zgarmaydi.
   */
  async replaceLessonVocabulary(lessonId: string, items: MeaningInput[]) {
    // Bitta qator = bitta ma'no. Ko'p ma'noli so'z bir necha qatorda keladi (book = kitob / band qilmoq) —
    // so'z bir marta saqlanadi, juftliklar alohida. Faqat so'z+tarjima bir xil bo'lgan takror qator tashlanadi.
    const seen = new Set<string>();
    const words = items.filter((i) => {
      const key = meaningKey(i.word ?? '', i.translation ?? '');
      if (!i.word?.trim() || !i.translation?.trim() || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!words.length) throw new BadRequestException("So'zlar ro'yxati bo'sh");

    const result = await this.wordRepo.manager.transaction(async (m) => {
      const [lesson] = await m.query(`SELECT id, vocab_set_no FROM lessons WHERE id = $1 FOR UPDATE`, [lessonId]);
      if (!lesson) throw new NotFoundException('Dars topilmadi');
      const oldSet = Number(lesson.vocab_set_no);
      const newSet = oldSet + 1;

      // Faolligi bor o'quvchilar eski to'plamda qoladi (allaqachon mixlanganlar tegilmaydi)
      const pinned: { user_id: string }[] = await m.query(
        `INSERT INTO user_lesson_vocab_set (user_id, lesson_id, set_no)
         SELECT DISTINCT t.user_id, $1::uuid, $2::int FROM (
           SELECT uvp.user_id
             FROM user_vocabulary_progress uvp
             JOIN vocabulary_relations r ON r.id = uvp.pair_id
             JOIN vocabularys src ON src.id = r.vocabulary_id
            WHERE src.lesson_id = $1 AND src.set_no = $2 AND src.lang = 'en'
              AND (uvp.attempts > 0 OR uvp.status <> 'new')
           UNION SELECT user_id FROM vocabulary_stage_progress WHERE lesson_id = $1
           UNION SELECT user_id FROM vocabulary_coin_tests WHERE lesson_id = $1
         ) t
         ON CONFLICT (user_id, lesson_id) DO NOTHING
         RETURNING user_id`,
        [lessonId, oldSet],
      );

      await m.query(`UPDATE lessons SET vocab_set_no = $2 WHERE id = $1`, [lessonId, newSet]);

      const saved = await this.saveMeanings(m, lessonId, newSet, words);
      return { oldSet, newSet, pinnedStudents: pinned.length, created: saved.pairIds.length, enWords: saved.newEnWords };
    });

    this.voiceInBackground(result.enWords);

    return {
      retiredSet: result.oldSet,
      activeSet: result.newSet,
      pinnedStudents: result.pinnedStudents,
      created: result.created,
    };
  }

  // ─── Teacher: pairs for lesson ──────────────────────────────────────────────

  async getPairsForLesson(lessonId: string, onlyPairIds?: string[]) {
    const lesson = await this.lessonRepo.findOne({ where: { id: lessonId } });
    const words = await this.wordRepo.find({
      where: { lessonId, lang: 'en', setNo: lesson?.vocabSetNo ?? 1 },
      order: { orderIndex: 'ASC' },
    });
    const wordIds = words.map((w) => w.id);
    if (!wordIds.length) return [];

    const qb = this.pairRepo
      .createQueryBuilder('r')
      .leftJoinAndSelect('r.vocabulary', 'src')
      .leftJoinAndSelect('r.translation', 'trg')
      .leftJoinAndSelect('r.category', 'cat')
      .where('r.vocabulary_id IN (:...ids)', { ids: wordIds })
      .orderBy('src.order_index', 'ASC')
      .addOrderBy('r.created_at', 'ASC');
    if (onlyPairIds) qb.andWhere('r.id IN (:...only)', { only: onlyPairIds.length ? onlyPairIds : [NIL_UUID] });
    const pairs = await qb.getMany();
    if (!pairs.length) return [];

    // «Urinish» / «Qiyinlik» — barcha javoblar daftaridan (vocabulary_practice_logs):
    // eski sessiyalar, Testlash lentasi, Lug'at tabidagi takror va coinli sinov.
    const stats = await this.logRepo
      .createQueryBuilder('l')
      .select('l.pair_id', 'pairId')
      .addSelect('COUNT(*)::int', 'attempts')
      .addSelect('COUNT(*) FILTER (WHERE l.correct = false)::int', 'wrong')
      .where('l.pair_id IN (:...pairIds)', { pairIds: pairs.map((p) => p.id) })
      .groupBy('l.pair_id')
      .getRawMany<{ pairId: string; attempts: number; wrong: number }>();
    const statMap = new Map(stats.map((r) => [r.pairId, r]));

    // Teacher «Misolsiz» filtri uchun — har juftlikdagi misol gaplar soni (bitta GROUP BY)
    const exampleCounts = await this.exampleRepo
      .createQueryBuilder('e')
      .select('e.pairId', 'pairId')
      .addSelect('COUNT(*)::int', 'cnt')
      .where('e.pairId IN (:...pairIds)', { pairIds: pairs.map((p) => p.id) })
      .groupBy('e.pairId')
      .getRawMany<{ pairId: string; cnt: number }>();
    const exampleMap = new Map(exampleCounts.map((r) => [r.pairId, Number(r.cnt)]));
    const links = await this.linksFor(pairs.map((p) => meaningKey(p.vocabulary.word, p.translation.word)));

    return pairs.map((p) => {
      const st = statMap.get(p.id);
      // daftar bo'lmasa (juda eski ma'lumot) — juftlikdagi hisoblagich
      const attempts = Math.max(Number(st?.attempts ?? 0), Number(p.attempts ?? 0));
      const wrongAttempts = st && Number(st.attempts) >= Number(p.attempts ?? 0) ? Number(st.wrong) : Number(p.wrongAttempts ?? 0);
      return {
        pairId:        p.id,
        vocabularyId:  p.vocabularyId,
        translationId: p.translationId,
        word:          p.vocabulary.word,
        ipa:           p.vocabulary.ipa,
        pos:           p.pos ?? p.vocabulary.pos,
        imageUrl:      p.imageUrl ?? p.vocabulary.imageUrl,
        translation:   p.translation.word,
        attempts,
        wrongAttempts,
        difficulty:    attempts > 0 ? wrongAttempts / attempts : 0,
        exampleCount:  exampleMap.get(p.id) ?? 0,
        collocations:  p.collocations ?? [],
        category:      p.category ? { id: p.category.id, name: p.category.name } : null,
        links:         links.get(meaningKey(p.vocabulary.word, p.translation.word)) ?? [],
      };
    });
  }

  // ─── Pair detail (teacher edit + student word card) ─────────────────────────

  async getPairDetail(pairId: string, userId?: string) {
    const pair = await this.pairRepo.findOne({
      where: { id: pairId },
      relations: ['vocabulary', 'translation', 'category'],
    });
    if (!pair) throw new NotFoundException('Juft topilmadi');

    const key = meaningKey(pair.vocabulary.word, pair.translation.word);
    const [examples, progress, allLinks, reached] = await Promise.all([
      this.exampleRepo.find({ where: { pairId }, order: { orderIndex: 'ASC' } }),
      userId ? this.progressRepo.findOne({ where: { userId, pairId } }) : null,
      this.linksFor([key]),
      this.lessonGating.getReachedLessonIds(userId),
    ]);
    const links = (allLinks.get(key) ?? []).filter((l) => !reached || (!!l.lessonId && reached.has(l.lessonId)));

    return {
      pairId:        pair.id,
      vocabularyId:  pair.vocabularyId,
      translationId: pair.translationId,
      word:          pair.vocabulary.word,
      ipa:           pair.vocabulary.ipa,
      pos:           pair.pos ?? pair.vocabulary.pos,
      imageUrl:      pair.imageUrl ?? pair.vocabulary.imageUrl,
      voiceFileId:   pair.vocabulary.voiceFileId,
      translation:   pair.translation.word,
      difficulty:    pair.difficulty,
      attempts:      pair.attempts,
      wrongAttempts: pair.wrongAttempts,
      collocations: pair.collocations ?? [],
      category:  pair.category ? { id: pair.category.id, name: pair.category.name } : null,
      // Talaba — faqat yetib kelgan darslaridagi ma'nolar; teacher — hammasi
      links,
      synonyms:  links.filter((l) => l.kind === 'syn').map((l) => l.word),
      antonyms:  links.filter((l) => l.kind === 'ant').map((l) => l.word),
      examples:  examples.map((e) => ({
        id:            e.id,
        englishText:   e.englishText,
        uzbekText:     e.uzbekText,
        highlightWord: e.highlightWord,
        orderIndex:    e.orderIndex,
      })),
      userProgress: progress ? {
        status:        progress.status,
        attempts:      progress.attempts,
        wrongAttempts: progress.wrongAttempts,
        nextReviewAt:  progress.nextReviewAt?.toISOString() ?? null,
      } : null,
    };
  }

  // ─── Student: lessons vocabulary summary ───────────────────────────────────

  async getLessonsSummary(userId: string) {
    const rows = await this.wordRepo
      .createQueryBuilder('v')
      .select('DISTINCT v.lesson_id', 'lessonId')
      .where('v.lang = :lang', { lang: 'en' })
      .andWhere('v.lesson_id IS NOT NULL')
      .getRawMany();

    const reached = await this.lessonGating.getReachedLessonIds(userId);
    const lessonIds: string[] = rows
      .map((r) => r.lessonId)
      .filter((id): id is string => !!id && (!reached || reached.has(id)));
    if (!lessonIds.length) return [];

    const [lessons, allWords] = await Promise.all([
      this.lessonRepo.find({ where: { id: In(lessonIds) }, relations: ['unit'], order: { unitId: 'ASC', orderIndex: 'ASC' } }),
      this.wordRepo
        .createQueryBuilder('src')
        .where('src.lang = :lang', { lang: 'en' })
        .andWhere('src.lesson_id IN (:...lessonIds)', { lessonIds })
        .andWhere('vocab_visible(:vsUser, src.lesson_id, src.set_no)', { vsUser: userId })
        .getMany(),
    ]);

    const wordsByLesson = new Map<string, string[]>();
    for (const w of allWords) {
      if (!w.lessonId) continue;
      if (!wordsByLesson.has(w.lessonId)) wordsByLesson.set(w.lessonId, []);
      wordsByLesson.get(w.lessonId)!.push(w.id);
    }

    const allWordIds = allWords.map((w) => w.id);
    const allPairs = allWordIds.length
      ? await this.pairRepo.find({ where: { vocabularyId: In(allWordIds) } })
      : [];

    const pairByWordId = new Map(allPairs.map((p) => [p.vocabularyId, p.id]));

    const pairIds = allPairs.map((p) => p.id);
    const progressList = pairIds.length
      ? await this.progressRepo.find({ where: { userId, pairId: In(pairIds) } })
      : [];
    const progressMap = new Map(progressList.map((p) => [p.pairId, p]));

    return lessons.map((lesson) => {
      const wordIds    = wordsByLesson.get(lesson.id) ?? [];
      const totalPairs = wordIds.map((wid) => pairByWordId.get(wid)).filter(Boolean).length;

      let mastered = 0;
      let learning = 0;
      for (const wid of wordIds) {
        const pairId = pairByWordId.get(wid);
        if (!pairId) continue;
        const status = progressMap.get(pairId)?.status;
        if (status === VocabStatus.mastered) mastered++;
        else if (status === VocabStatus.learning) learning++;
      }

      return {
        lessonId:        lesson.id,
        lessonName:      lesson.lessonName,
        unitNumber:      lesson.unit?.number ?? null,
        cefrLevel:       lesson.cefrLevel,
        orderIndex:      lesson.orderIndex,
        totalPairs,
        mastered,
        learning,
        newCount:        totalPairs - mastered - learning,
        progressPercent: totalPairs > 0 ? Math.round((mastered / totalPairs) * 100) : 0,
      };
    });
  }

  // ─── Student: vocabulary list ───────────────────────────────────────────────

  /**
   * Talabaning lug'at ro'yxati (Lug'at → Asosiy, filtr bilan).
   *
   * Filtrlar (hammasi ixtiyoriy, birga ishlaydi):
   *   - `lessonId`  — bitta mavzu (dars);
   *   - `sectionId` — butun bo'lim (unit) darslari; `lessonId` bo'lsa e'tiborsiz;
   *   - `status`    — vergul bilan bir nechta: "new,learning";
   *   - `preset`    — tavsiya etilgan to'plam (hard/overdue/today/new). Qoidalar
   *                   `getStudentStats` va `startSession` bilan AYNAN bir xil —
   *                   filtr oynasidagi son, ro'yxat va test bir-biriga mos kelsin.
   */
  async getStudentVocabulary(userId: string, filters: {
    lessonId?: string;
    sectionId?: string;
    status?: string;
    preset?: string;
  }) {
    const empty = { pairs: [], stats: { total: 0, mastered: 0, learning: 0, new: 0, hard: 0, dueToday: 0, overdue: 0 } };
    // Faqat shu o'quvchiga ko'rinadigan lug'at to'plami (vocab_visible)
    const wordQb = this.wordRepo
      .createQueryBuilder('src')
      .where('src.lang = :lang', { lang: 'en' })
      .andWhere('vocab_visible(:vsUser, src.lesson_id, src.set_no)', { vsUser: userId })
      .orderBy('src.orderIndex', 'ASC');
    // Faqat talaba yetib kelgan darslar so'zlari
    const scope = await this.reachedLessonsWhere(userId);
    if (scope) wordQb.andWhere(scope[0], scope[1]);
    if (filters.lessonId) {
      wordQb.andWhere('src.lesson_id = :fLesson', { fLesson: filters.lessonId });
    } else if (filters.sectionId) {
      // Bo'lim id si dars id si emas — avval bo'lim darslari olinadi
      const lessons = await this.lessonRepo.find({ where: { unitId: filters.sectionId }, select: { id: true } });
      if (!lessons.length) return empty;
      wordQb.andWhere('src.lesson_id IN (:...fLessons)', { fLessons: lessons.map((l) => l.id) });
    }
    const statuses = parseStatuses(filters.status);
    const preset   = filters.preset as SessionFilter | undefined;

    const words = await wordQb.getMany();
    const wordIds = words.map((w) => w.id);
    if (!wordIds.length) return empty;

    const pairs = await this.pairRepo
      .createQueryBuilder('r')
      .leftJoinAndSelect('r.vocabulary', 'src')
      .leftJoinAndSelect('r.translation', 'trg')
      .where('r.vocabulary_id IN (:...ids)', { ids: wordIds })
      .getMany();

    const progressList = await this.progressRepo.find({ where: { userId } });
    const progressMap  = new Map(progressList.map((p) => [p.pairId, p]));
    const now = new Date();

    // Build lesson order map only when needed (no lessonId filter = multiple lessons)
    const lessonOrderMap = new Map<string, number>();
    const nowMs = now.getTime();
    if (!filters.lessonId) {
      const lessonIds = [...new Set(words.map((w) => w.lessonId).filter((id): id is string => !!id))];
      if (lessonIds.length) {
        const lessons = await this.lessonRepo.find({ where: { id: In(lessonIds) } });
        for (const lesson of lessons) lessonOrderMap.set(lesson.id, lesson.orderIndex);
      }
    }
    const wordMetaMap = new Map(words.map((w) => [
      w.id,
      { lessonOrder: lessonOrderMap.get(w.lessonId ?? '') ?? 0, wordOrder: w.orderIndex },
    ]));

    // Sort keys stored separately — avoids polluting the output shape
    type SortKey = { group: number; status: VocabStatus; lessonOrder: number; wordOrder: number; pairCreatedAt: Date; nextReviewAt: Date | null; lastReviewedAt: Date | null };
    const sortKeys = new Map<string, SortKey>();

    const result = pairs
      .filter((pair) => {
        const prog   = progressMap.get(pair.id);
        const status = prog?.status ?? VocabStatus.new;
        if (statuses.length && !statuses.includes(status)) return false;
        if (preset && !matchesPreset(preset, prog, nowMs)) return false;
        const meta = wordMetaMap.get(pair.vocabularyId);
        sortKeys.set(pair.id, {
          group:          preset === 'priority' ? (priorityGroup(prog, nowMs) ?? 9) : 0,
          status,
          lessonOrder:    meta?.lessonOrder ?? 0,
          wordOrder:      meta?.wordOrder   ?? 0,
          pairCreatedAt:  pair.createdAt,
          nextReviewAt:   prog?.nextReviewAt  ?? null,
          lastReviewedAt: prog?.updatedAt     ?? null,
        });
        return true;
      })
      .map((pair) => {
        const prog = progressMap.get(pair.id);
        return {
          pairId:        pair.id,
          word:          pair.vocabulary.word,
          translation:   pair.translation.word,
          ipa:           pair.vocabulary.ipa,
          pos:           pair.vocabulary.pos,
          imageUrl:      pair.vocabulary.imageUrl,
          voiceFileId:   pair.vocabulary.voiceFileId,
          status:        prog?.status ?? VocabStatus.new,
          attempts:      prog?.attempts      ?? 0,
          wrongAttempts: prog?.wrongAttempts ?? 0,
          nextReviewAt:  prog?.nextReviewAt  ?? null,
          isDueToday:    prog?.nextReviewAt ? prog.nextReviewAt <= now : false,
        };
      });

    const STATUS_ORDER: Record<string, number> = {
      [VocabStatus.new]:      0,
      [VocabStatus.learning]: 1,
      [VocabStatus.mastered]: 2,
    };

    result.sort((a, b) => {
      const ka = sortKeys.get(a.pairId)!;
      const kb = sortKeys.get(b.pairId)!;
      // priority: avval guruh ketma-ketligi (qiynalgan → uzoq → bugun → yangi)
      if (ka.group !== kb.group) return ka.group - kb.group;
      const sa = STATUS_ORDER[ka.status] ?? 3;
      const sb = STATUS_ORDER[kb.status] ?? 3;
      if (sa !== sb) return sa - sb;

      if (ka.status === VocabStatus.new) {
        if (ka.lessonOrder !== kb.lessonOrder) return ka.lessonOrder - kb.lessonOrder;
        if (ka.wordOrder   !== kb.wordOrder)   return ka.wordOrder   - kb.wordOrder;
        return ka.pairCreatedAt.getTime() - kb.pairCreatedAt.getTime();
      }

      if (ka.status === VocabStatus.learning) {
        if (!ka.nextReviewAt && !kb.nextReviewAt) return 0;
        if (!ka.nextReviewAt) return 1;
        if (!kb.nextReviewAt) return -1;
        return ka.nextReviewAt.getTime() - kb.nextReviewAt.getTime();
      }

      // mastered: lastReviewedAt DESC
      if (!ka.lastReviewedAt && !kb.lastReviewedAt) return 0;
      if (!ka.lastReviewedAt) return 1;
      if (!kb.lastReviewedAt) return -1;
      return kb.lastReviewedAt.getTime() - ka.lastReviewedAt.getTime();
    });

    const stats = {
      total:    result.length,
      mastered: result.filter((p) => p.status === VocabStatus.mastered).length,
      learning: result.filter((p) => p.status === VocabStatus.learning).length,
      new:      result.filter((p) => p.status === VocabStatus.new).length,
      hard:     result.filter((p) => p.wrongAttempts > p.attempts / 2 && p.attempts > 0).length,
      dueToday: result.filter((p) => p.isDueToday).length,
      overdue:  result.filter((p) => !!p.nextReviewAt && nowMs - p.nextReviewAt.getTime() > OVERDUE_MS).length,
    };

    return { pairs: result, stats };
  }

  // ─── Student: dashboard stats ───────────────────────────────────────────────

  async getStudentStats(userId: string) {
    // Faqat inglizcha so'z juftlari — ro'yxat (`getStudentVocabulary`) ham
    // aynan shularni ko'rsatadi, filtr kartasidagi son ro'yxat bilan mos kelsin
    const scope = await this.reachedLessonsWhere(userId);
    let total: number;
    let progressList: UserVocabularyProgress[];
    if (scope) {
      // Talaba: faqat yetib kelgan darslar (ro'yxat bilan bir xil to'plam)
      const rows: { id: string }[] = await this.pairRepo
        .createQueryBuilder('r')
        .select('r.id', 'id')
        .innerJoin('r.vocabulary', 'src')
        .where('src.lang = :lang', { lang: 'en' })
        .andWhere('vocab_visible(:vsUser, src.lesson_id, src.set_no)', { vsUser: userId })
        .andWhere(scope[0], scope[1])
        .getRawMany();
      const ids = rows.map((r) => r.id);
      total = ids.length;
      progressList = ids.length ? await this.progressRepo.find({ where: { userId, pairId: In(ids) } }) : [];
    } else {
      [total, progressList] = await Promise.all([
        this.pairRepo
          .createQueryBuilder('r')
          .innerJoin('r.vocabulary', 'src')
          .where('src.lang = :lang', { lang: 'en' })
          .getCount(),
        this.progressRepo.find({ where: { userId } }),
      ]);
    }

    const now = new Date();
    const mastered = progressList.filter((p) => p.status === VocabStatus.mastered).length;
    const learning = progressList.filter((p) => p.status === VocabStatus.learning).length;
    // «Qiynalgan» = «O'sish nuqtalari» ro'yxati bilan BIR XIL qoida (VocabularyLearnService.isGrowth, 2026-11-22):
    // kamida N marta xato, hali mustahkam emas va mashq bilan ro'yxatdan chiqarilmagan
    const hard     = progressList.filter(
      (p) => p.wrongAttempts >= LEARN_RULES.growthMinWrong && p.status !== VocabStatus.mastered && !p.growthCleared,
    ).length;
    const dueToday = progressList.filter((p) => p.nextReviewAt && p.nextReviewAt <= now).length;
    const overdue  = progressList.filter((p) => p.nextReviewAt && now.getTime() - p.nextReviewAt.getTime() > OVERDUE_MS).length;

    return { total, mastered, learning, new: total - mastered - learning, hard, dueToday, overdue };
  }

  // ─── Student: vocabulary home (current lesson + due/overdue) ───────────────

  async getVocabularyHome(userId: string, lessonId?: string) {
    const now          = new Date();
    const selectedIds: string[] = [];
    const idSet        = new Set<string>();
    const scope        = await this.reachedLessonsWhere(userId);

    // Part 1: current lesson vocab (order_index asc, max 30)
    if (lessonId) {
      const rows: { id: string }[] = await this.pairRepo
        .createQueryBuilder('r')
        .select('r.id', 'id')
        .innerJoin('r.vocabulary', 'src')
        .where('src.lang = :lang AND src.lesson_id = :lessonId', { lang: 'en', lessonId })
        .andWhere('vocab_visible(:vsUser, src.lesson_id, src.set_no)', { vsUser: userId })
        .andWhere(scope ? scope[0] : 'TRUE', scope ? scope[1] : {})
        .orderBy('src.order_index', 'ASC')
        .limit(30)
        .getRawMany();

      for (const row of rows) {
        if (!idSet.has(row.id)) { idSet.add(row.id); selectedIds.push(row.id); }
      }
    }

    // Part 2: due/overdue from other lessons (mastered emas, vaqti kelgan)
    const remaining = 50 - selectedIds.length;
    if (remaining > 0) {
      const dueQb = this.pairRepo
        .createQueryBuilder('r')
        .select('r.id', 'id')
        .innerJoin('r.vocabulary', 'src')
        .innerJoin(
          'user_vocabulary_progress',
          'uvp',
          'uvp.pair_id = r.id AND uvp.user_id = :userId',
          { userId },
        )
        .where('src.lang = :lang', { lang: 'en' })
        .andWhere('uvp.status != :mastered', { mastered: VocabStatus.mastered })
        .andWhere('uvp.next_review_at <= :now', { now });
      if (scope) dueQb.andWhere(scope[0], scope[1]);

      if (lessonId) {
        dueQb.andWhere('(src.lesson_id IS NULL OR src.lesson_id != :lessonId)', { lessonId });
      }

      const dueRows: { id: string }[] = await dueQb
        .orderBy('uvp.next_review_at', 'ASC')
        .limit(remaining)
        .getRawMany();

      for (const row of dueRows) {
        if (!idSet.has(row.id)) { idSet.add(row.id); selectedIds.push(row.id); }
      }
    }

    if (!selectedIds.length) return { total: 0, pairs: [] };

    // Full data faqat tanlangan ID lar uchun (2 parallel query)
    const [pairs, progressList] = await Promise.all([
      this.pairRepo
        .createQueryBuilder('r')
        .leftJoinAndSelect('r.vocabulary', 'src')
        .leftJoinAndSelect('r.translation', 'trg')
        .where('r.id IN (:...ids)', { ids: selectedIds })
        .getMany(),
      this.progressRepo.find({ where: { userId, pairId: In(selectedIds) } }),
    ]);

    const pairMap     = new Map(pairs.map((p) => [p.id, p]));
    const progressMap = new Map(progressList.map((p) => [p.pairId, p]));

    const result = selectedIds
      .map((id) => pairMap.get(id))
      .filter((p): p is NonNullable<typeof p> => !!p)
      .map((pair) => {
        const prog = progressMap.get(pair.id);
        return {
          pairId:        pair.id,
          word:          pair.vocabulary.word,
          translation:   pair.translation.word,
          ipa:           pair.vocabulary.ipa,
          pos:           pair.vocabulary.pos,
          imageUrl:      pair.vocabulary.imageUrl,
          voiceFileId:   pair.vocabulary.voiceFileId,
          status:        prog?.status        ?? VocabStatus.new,
          isDueToday:    prog?.nextReviewAt ? prog.nextReviewAt <= now : false,
          nextReviewAt:  prog?.nextReviewAt  ?? null,
          attempts:      prog?.attempts      ?? 0,
          wrongAttempts: prog?.wrongAttempts ?? 0,
        };
      });

    return { total: result.length, pairs: result };
  }

  // ─── Student: start session ─────────────────────────────────────────────────

  async startSession(userId: string, params: {
    filter: SessionFilter;
    mode?: SessionMode;
    stage?: number;
    lessonId?: string;
    sectionId?: string;
    status?: string;
    limit?: number;
  }) {
    // ── Bosqichli sessiya: tur bosqichdan, so'zlar — dars lug'ati to'liq ────
    const stageDef = params.stage ? VOCAB_STAGES.find((st) => st.stage === params.stage) : undefined;
    if (params.stage && !stageDef) throw new BadRequestException("Noto'g'ri bosqich");
    if (stageDef) {
      if (!params.lessonId) throw new BadRequestException('Bosqich uchun lessonId kerak');
      if (stageDef.stage > 1) {
        const prev = await this.stageRepo.findOne({
          where: { userId, lessonId: params.lessonId, stage: stageDef.stage - 1 },
        });
        if (!prev?.passed) {
          throw new ForbiddenException(`Avval ${stageDef.stage - 1}-bosqichni o'ting`);
        }
      }
      params = { ...params, mode: stageDef.mode, filter: 'custom', status: undefined, sectionId: undefined, limit: 200 };
    }
    if (!params.mode) throw new BadRequestException('Rejim (mode) yoki bosqich (stage) kerak');
    const mode: SessionMode = params.mode;

    // 50 lik chegara darsdagi so'zlar sonidan kichik bo'lib qolardi (70 ta
    // so'zli darsda sessiya umuman boshlanmasdi) — endi 200 tagacha
    const limit = Math.min(params.limit ?? 20, 200);
    const now   = new Date();
    const overdueCutoff = new Date(now.getTime() - OVERDUE_MS);

    // ── Step 1: filtered + random IDs at DB level (light query) ──────────────
    const idQb = this.pairRepo
      .createQueryBuilder('r')
      .select('r.id', 'id')
      .innerJoin('r.vocabulary', 'src')
      .leftJoin(
        'user_vocabulary_progress',
        'uvp',
        'uvp.pair_id = r.id AND uvp.user_id = :userId',
        { userId },
      )
      .where('src.lang = :lang', { lang: 'en' })
      // o'quvchiga ko'rinadigan lug'at to'plami (almashtirilgan darslarda eski/yangi aralashmasin)
      .andWhere('vocab_visible(:vsUser, src.lesson_id, src.set_no)', { vsUser: userId });
    // Talaba: faqat yetib kelgan darslar so'zlari (ro'yxat bilan bir xil)
    const scope = await this.reachedLessonsWhere(userId);
    if (scope) idQb.andWhere(scope[0], scope[1]);

    if (params.lessonId) {
      idQb.andWhere('src.lesson_id = :lessonId', { lessonId: params.lessonId });
    } else if (params.sectionId) {
      // Bo'lim (unit) bo'yicha — bo'limdagi hamma darslar lug'ati
      idQb.andWhere('src.lesson_id IN (SELECT l.id FROM lessons l WHERE l.unit_id = :sectionId)', {
        sectionId: params.sectionId,
      });
    }

    switch (params.filter) {
      case 'new':
        idQb.andWhere("(uvp.id IS NULL OR uvp.status = 'new')");
        break;
      case 'today':
        idQb.andWhere('uvp.next_review_at IS NOT NULL AND uvp.next_review_at <= :now', { now });
        break;
      case 'hard':
        idQb.andWhere('uvp.attempts > 0 AND uvp.wrong_attempts > uvp.attempts / 2.0');
        break;
      case 'overdue':
        idQb.andWhere('uvp.next_review_at < :cutoff', { cutoff: overdueCutoff });
        break;
      case 'priority':
        // qiynalgan YOKI takrorlash vaqti kelgan (uzoq takrorlanmaganlar ham shu yerda) YOKI yangi
        idQb.andWhere(
          "((uvp.attempts > 0 AND uvp.wrong_attempts > uvp.attempts / 2.0)" +
          ' OR (uvp.next_review_at IS NOT NULL AND uvp.next_review_at <= :now)' +
          " OR uvp.id IS NULL OR uvp.status = 'new')",
          { now },
        );
        // guruh ketma-ketligi `priorityGroup` bilan bir xil
        idQb.addSelect(
          'CASE WHEN uvp.attempts > 0 AND uvp.wrong_attempts > uvp.attempts / 2.0 THEN 0' +
          ' WHEN uvp.next_review_at < :cutoff THEN 1' +
          ' WHEN uvp.next_review_at <= :now THEN 2 ELSE 3 END',
          'grp',
        ).setParameters({ cutoff: overdueCutoff, now });
        break;
      case 'custom': {
        // Bir nechta status (vergul bilan): "new,learning"
        const statuses = parseStatuses(params.status);
        if (statuses.length) {
          const others = statuses.filter((st) => st !== VocabStatus.new);
          const conds: string[] = [];
          if (statuses.includes(VocabStatus.new)) conds.push("uvp.id IS NULL OR uvp.status = 'new'");
          if (others.length) conds.push('uvp.status IN (:...statuses)');
          idQb.andWhere(`(${conds.join(' OR ')})`, { statuses: others });
        }
        break;
      }
    }

    // priority: avval qiynalganlar, keyin uzoq takrorlanmagan, bugun, yangi — guruh ichida tasodifiy
    if (params.filter === 'priority') idQb.orderBy('grp', 'ASC').addOrderBy('RANDOM()');
    else idQb.orderBy('RANDOM()');
    const rawIds: { id: string }[] = await idQb.limit(limit).getRawMany();
    const selectedIds = rawIds.map((r) => r.id);
    if (!selectedIds.length) return { sessionId: null, totalCards: 0, cards: [] };

    // ── Step 2: load full data only for selected pairs (4 parallel queries) ──
    const [pairs, progressList, examples, distractors] = await Promise.all([
      this.pairRepo
        .createQueryBuilder('r')
        .leftJoinAndSelect('r.vocabulary', 'src')
        .leftJoinAndSelect('r.translation', 'trg')
        .where('r.id IN (:...ids)', { ids: selectedIds })
        .getMany(),

      this.progressRepo.find({ where: { userId, pairId: In(selectedIds) } }),

      this.exampleRepo.find({ where: { pairId: In(selectedIds) }, order: { orderIndex: 'ASC' } }),

      // 100 random distractor words — not 7000
      this.wordRepo
        .createQueryBuilder('w')
        .select('w.word', 'word')
        .where('w.lang = :lang', { lang: 'uz' })
        .orderBy('RANDOM()')
        .limit(100)
        .getRawMany<{ word: string }>(),
    ]);

    // preserve ORDER BY RANDOM() order from step 1
    const idOrder = new Map(selectedIds.map((id, i) => [id, i]));
    pairs.sort((a, b) => (idOrder.get(a.id) ?? 0) - (idOrder.get(b.id) ?? 0));

    const progressMap  = new Map(progressList.map((p) => [p.pairId, p]));
    const exampleMap   = new Map<string, typeof examples>();
    for (const ex of examples) {
      if (!exampleMap.has(ex.pairId)) exampleMap.set(ex.pairId, []);
      exampleMap.get(ex.pairId)!.push(ex);
    }
    const distractorPool = distractors.map((d) => d.word);

    const cards = pairs.map((pair) => {
      const prog     = progressMap.get(pair.id);
      const hasAudio = !!pair.vocabulary.voiceFileId;

      let cardMode: SessionMode = mode;

      // audio modeni faqat audio fayli bor so'zlar uchun ishlatish
      if (cardMode === 'audio' && !hasAudio) {
        cardMode = 'multiple_choice';
      }

      const needsOptions = cardMode === 'multiple_choice' || cardMode === 'audio';
      const options = needsOptions
        ? [
            ...distractorPool
              .filter((w) => w !== pair.translation.word)
              .sort(() => Math.random() - 0.5)
              .slice(0, 3),
            pair.translation.word,
          ].sort(() => Math.random() - 0.5)
        : null;

      return {
        pairId:      pair.id,
        word:        pair.vocabulary.word,
        ipa:         pair.vocabulary.ipa,
        pos:         pair.vocabulary.pos,
        imageUrl:    pair.vocabulary.imageUrl,
        voiceFileId: pair.vocabulary.voiceFileId,
        translation: pair.translation.word,
        examples:    (exampleMap.get(pair.id) ?? []).map((e) => ({
          englishText:   e.englishText,
          uzbekText:     e.uzbekText,
          highlightWord: e.highlightWord,
        })),
        mode:       cardMode,
        options,
        userStatus: prog?.status ?? VocabStatus.new,
        attempts:   prog?.attempts ?? 0,
      };
    });

    const session = await this.sessionRepo.save(
      this.sessionRepo.create({
        userId,
        completedCount: 0,
        timeSpentSec:   0,
        lessonId:       stageDef ? params.lessonId! : null,
        stage:          stageDef?.stage ?? null,
        totalCards:     cards.length,
      }),
    );

    return { sessionId: session.id, stage: stageDef?.stage ?? null, totalCards: cards.length, cards };
  }

  // ─── Internal: batch-process answers (used by submitSession + reviewPair) ───

  private async _processAnswers(
    userId: string,
    answers: { pairId: string; correct: boolean; mode?: PracticeMode }[],
    sessionId?: string,
  ) {
    const pairIds = answers.map((a) => a.pairId);

    // Batch load — avoids N+1
    const [pairs, existingProgress] = await Promise.all([
      this.pairRepo.find({ where: { id: In(pairIds) } }),
      this.progressRepo.find({ where: { userId, pairId: In(pairIds) } }),
    ]);

    const pairMap     = new Map(pairs.map((p) => [p.id, p]));
    const progressMap = new Map(existingProgress.map((p) => [p.pairId, p]));

    const updatedProgress: UserVocabularyProgress[] = [];
    const updatedPairs: VocabularyRelation[]        = [];
    const newLogs: VocabularyPracticeLog[]          = [];

    let correct = 0;

    for (const ans of answers) {
      const pair = pairMap.get(ans.pairId);
      if (!pair) continue;

      let progress = progressMap.get(ans.pairId);
      if (!progress) {
        progress = this.progressRepo.create({
          userId, pairId: ans.pairId, status: VocabStatus.new, attempts: 0, wrongAttempts: 0,
        });
      }

      progress.attempts += 1;
      progress.lastAttemptAt = new Date();
      if (!ans.correct) progress.wrongAttempts += 1;

      const errorRate = progress.wrongAttempts / progress.attempts;
      progress.nextReviewAt = new Date(Date.now() + (ans.correct ? (errorRate < 0.2 ? REVIEW_MS_GOOD : REVIEW_MS_OK) : REVIEW_MS_FAIL));

      // Tayyorlov: faqat new → learning. Mustahkam holat coinli sinovda beriladi.
      progress.status = computeVocabStatus(progress.status);

      pair.attempts     += 1;
      if (!ans.correct) pair.wrongAttempts += 1;
      pair.difficulty    = pair.attempts > 0 ? pair.wrongAttempts / pair.attempts : 0;

      updatedProgress.push(progress);
      updatedPairs.push(pair);
      newLogs.push(this.logRepo.create({
        sessionId: sessionId ?? null,
        pairId:    ans.pairId,
        mode:      ans.mode ?? 'flashcard',
        correct:   ans.correct,
      }));

      if (ans.correct) correct++;
    }

    // Batch save — 3 queries instead of 5N
    await Promise.all([
      this.progressRepo.save(updatedProgress),
      this.pairRepo.save(updatedPairs),
      this.logRepo.save(newLogs),
    ]);

    /**
     * TAYYORLOV REJIMLARI COIN BERMAYDI (2026-09 qarori).
     *
     * Lug'at coini faqat COINLI SINOVDA beriladi (`VocabularyCoinTestService`):
     * dars lug'atidagi hamma so'z 10 soniyalik taymer bilan so'raladi, coin
     * urinish raqami va foizga qarab hisoblanadi. Flashcard / variantli / yozib
     * / audio / aralash — sinovga tayyorlanish uchun; ular so'zni faqat
     * "o'rganilmoqda" holatiga o'tkazadi. Shu sababli `xpEarned` = 0 va
     * `masteredNew` = 0 — ilova natija ekranida buni izoh bilan ko'rsatadi.
     *
     * Faollik esa qayd etiladi — streak uzilmasin.
     */
    if (answers.length) await this.xpService.touchActivity(userId);

    return { totalCards: answers.length, correct, wrong: answers.length - correct, xpEarned: 0, masteredNew: 0, updatedProgress };
  }

  // ─── Student: submit session answers ────────────────────────────────────────

  async submitSession(
    userId: string,
    answers: { pairId: string; correct: boolean; mode?: PracticeMode }[],
    sessionId?: string,
    timeSpentSec?: number,
  ) {
    // Sessiya submitdan OLDIN o'qiladi: completedCount > 0 bo'lsa bu takroriy
    // yuborish — bosqich urinishi ikki marta sanalmasin
    const session = sessionId
      ? await this.sessionRepo.findOne({ where: { id: sessionId, userId } })
      : null;

    const { totalCards, correct, wrong, xpEarned, masteredNew } = await this._processAnswers(userId, answers, sessionId);

    if (sessionId) {
      await this.sessionRepo.update({ id: sessionId, userId }, { completedCount: answers.length, timeSpentSec: timeSpentSec ?? 0 });
    }

    const stage = session?.stage && session.lessonId && session.completedCount === 0
      ? await this._recordStageResult(userId, session, answers)
      : null;

    return { totalCards, correct, wrong, xpEarned, masteredNew, stage };
  }

  // ─── Student: lug'at bosqichlari ────────────────────────────────────────────

  /**
   * Bosqich natijasini yozadi. Foiz server tomonda sessiyada berilgan
   * kartalar soniga (`session.totalCards`) nisbatan hisoblanadi — so'z bo'yicha
   * oxirgi javob olinadi, bir so'zni takror yuborib foizni oshirib bo'lmaydi.
   */
  private async _recordStageResult(
    userId: string,
    session: VocabularySession,
    answers: { pairId: string; correct: boolean }[],
  ) {
    const def = VOCAB_STAGES.find((st) => st.stage === session.stage);
    if (!def || !session.lessonId) return null;

    const byPair = new Map<string, boolean>();
    for (const a of answers) byPair.set(a.pairId, a.correct);
    const total      = Math.max(session.totalCards, 1);
    const answered   = Math.min(byPair.size, total);
    const correctCnt = [...byPair.values()].filter(Boolean).length;
    const percent    = Math.min(100, Math.round((correctCnt / total) * 100));
    const completed  = answered >= total;
    const passedNow  = completed && percent >= def.passPercent;

    let row = await this.stageRepo.findOne({
      where: { userId, lessonId: session.lessonId, stage: def.stage },
    });
    if (!row) {
      row = this.stageRepo.create({
        userId, lessonId: session.lessonId, stage: def.stage,
        attempts: 0, lastPercent: 0, bestPercent: 0, passed: false, passedAt: null,
      });
    }
    const wasPassed = row.passed;
    row.attempts   += 1;
    row.lastPercent = percent;
    row.bestPercent = Math.max(row.bestPercent, percent);
    if (passedNow && !row.passed) {
      row.passed   = true;
      row.passedAt = new Date();
    }
    await this.stageRepo.save(row);
    // Lug'at «ishlangan» bo'ldi → «Lug'at» kartasi dars balliga qo'shiladi
    await this.lessonScore.refresh(userId, session.lessonId);

    const next = VOCAB_STAGES.find((st) => st.stage === def.stage + 1);
    return {
      stage:       def.stage,
      mode:        def.mode,
      passPercent: def.passPercent,
      percent,
      completed,
      passed:      row.passed,
      justPassed:  row.passed && !wasPassed,
      nextStage:   next && row.passed ? next.stage : null,
    };
  }

  /** GET /vocabulary/stages?lessonId= — bosqichlar holati (qulf, foiz, o'tildi) */
  async getStages(userId: string, lessonId: string) {
    const [rows, totalWords] = await Promise.all([
      this.stageRepo.find({ where: { userId, lessonId } }),
      this.pairRepo
        .createQueryBuilder('r')
        .innerJoin('r.vocabulary', 'src')
        .where('src.lessonId = :lessonId', { lessonId })
        .andWhere('src.lang = :lang', { lang: 'en' })
        .andWhere('vocab_visible(:vsUser, src.lesson_id, src.set_no)', { vsUser: userId })
        .getCount(),
    ]);
    const byStage = new Map(rows.map((r) => [r.stage, r]));

    let prevPassed = true;
    const stages = VOCAB_STAGES.map((def) => {
      const row      = byStage.get(def.stage);
      const unlocked = prevPassed;
      prevPassed     = !!row?.passed;
      return {
        stage:       def.stage,
        mode:        def.mode,
        passPercent: def.passPercent,
        unlocked,
        passed:      !!row?.passed,
        attempts:    row?.attempts ?? 0,
        lastPercent: row?.lastPercent ?? null,
        bestPercent: row?.bestPercent ?? null,
      };
    });

    // Joriy bosqich — birinchi o'tilmagan ochiq bosqich (hammasi o'tilgan bo'lsa null)
    const current = stages.find((st) => st.unlocked && !st.passed)?.stage ?? null;
    return { lessonId, totalWords, currentStage: current, allPassed: current === null, stages };
  }

  // ─── Student: review single pair (SRS) ──────────────────────────────────────

  async reviewPair(userId: string, pairId: string, correct: boolean) {
    const { xpEarned, updatedProgress } = await this._processAnswers(userId, [{ pairId, correct }]);
    const progress = updatedProgress[0];
    return {
      status:       progress?.status ?? VocabStatus.learning,
      nextReviewAt: progress?.nextReviewAt?.toISOString() ?? null,
      xpEarned,
    };
  }

  // ─── Teacher: student analytics ─────────────────────────────────────────────

  async getStudentAnalytics(studentId: string, lessonId?: string) {
    const wordQb = this.wordRepo
      .createQueryBuilder('src')
      .where('src.lang = :lang', { lang: 'en' })
      .andWhere('vocab_visible(:vsUser, src.lesson_id, src.set_no)', { vsUser: studentId });
    if (lessonId) wordQb.andWhere('src.lesson_id = :fLesson', { fLesson: lessonId });
    const words   = await wordQb.getMany();
    const wordIds = words.map((w) => w.id);

    const pairs = wordIds.length
      ? await this.pairRepo
          .createQueryBuilder('r')
          .leftJoinAndSelect('r.vocabulary', 'src')
          .leftJoinAndSelect('r.translation', 'trg')
          .where('r.vocabulary_id IN (:...ids)', { ids: wordIds })
          .getMany()
      : [];
    const pairIds = pairs.map((p) => p.id);

    const [progressList, logs] = await Promise.all([
      pairIds.length
        ? this.progressRepo.find({ where: { userId: studentId, pairId: In(pairIds) } })
        : Promise.resolve([]),
      pairIds.length
        ? this.logRepo
            .createQueryBuilder('l')
            .innerJoin('vocabulary_sessions', 's', 's.id = l.session_id AND s.user_id = :studentId AND s.created_at >= :since', { studentId, since: new Date(Date.now() - 30 * 86_400_000) })
            .where('l.pair_id IN (:...pairIds)', { pairIds })
            .orderBy('l.id', 'DESC')
            .getMany()
        : Promise.resolve([]),
    ]);

    const progressMap = new Map(progressList.map((p) => [p.pairId, p]));

    const MODES: PracticeMode[] = ['flashcard', 'multiple_choice', 'typing', 'audio'];
    const byMode: Record<string, { attempts: number; correct: number; accuracy: number }> = {};
    for (const mode of MODES) {
      const modeLogs    = logs.filter((l) => l.mode === mode);
      const modeCorrect = modeLogs.filter((l) => l.correct).length;
      byMode[mode] = {
        attempts: modeLogs.length,
        correct:  modeCorrect,
        accuracy: modeLogs.length > 0 ? Math.round((modeCorrect / modeLogs.length) * 100) : 0,
      };
    }

    const hardWords = pairs
      .flatMap((p) => {
        const prog = progressMap.get(p.id);
        if (!prog || prog.attempts === 0) return [];
        const accuracy = Math.round(((prog.attempts - prog.wrongAttempts) / prog.attempts) * 100);
        if (accuracy >= 50) return [];
        return [{ pairId: p.id, word: p.vocabulary.word, translation: p.translation.word, attempts: prog.attempts, wrongAttempts: prog.wrongAttempts, accuracy }];
      })
      .sort((a, b) => a.accuracy - b.accuracy)
      .slice(0, 10);

    const pairMap    = new Map(pairs.map((p) => [p.id, p]));
    const recentLogs = logs.slice(0, 20).map((l) => {
      const pair = pairMap.get(l.pairId);
      return {
        pairId:      l.pairId,
        word:        pair?.vocabulary?.word ?? '—',
        translation: pair?.translation?.word ?? '—',
        mode:        l.mode,
        correct:     l.correct,
      };
    });

    const mastered = progressList.filter((p) => p.status === VocabStatus.mastered).length;
    const learning = progressList.filter((p) => p.status === VocabStatus.learning).length;

    return {
      summary: {
        totalPairs: pairs.length,
        mastered,
        learning,
        new:        pairs.length - mastered - learning,
        totalLogs:  logs.length,
        byMode,
      },
      hardWords,
      recentLogs,
    };
  }

  // ─── Student: daily session stats ───────────────────────────────────────────

  async getDailySessionStats(userId: string, date?: string) {
    const day = date ? new Date(date) : new Date();
    const startOfDay = new Date(day);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(day);
    endOfDay.setHours(23, 59, 59, 999);

    const sessions = await this.sessionRepo
      .createQueryBuilder('s')
      .where('s.user_id = :userId', { userId })
      .andWhere('s.created_at >= :start', { start: startOfDay })
      .andWhere('s.created_at <= :end', { end: endOfDay })
      .orderBy('s.created_at', 'ASC')
      .getMany();

    if (!sessions.length) {
      return { date: startOfDay.toISOString().slice(0, 10), sessionCount: 0, totalCards: 0, totalCorrect: 0, totalWrong: 0, totalDurationSec: 0, avgDurationSec: 0, sessions: [] };
    }

    const sessionIds = sessions.map((s) => s.id);
    const logs = await this.logRepo.find({ where: { sessionId: In(sessionIds) } });

    const logsBySession = new Map<string, VocabularyPracticeLog[]>();
    for (const log of logs) {
      if (!log.sessionId) continue;
      const bucket = logsBySession.get(log.sessionId) ?? [];
      bucket.push(log);
      logsBySession.set(log.sessionId, bucket);
    }

    const sessionList = sessions.map((s) => {
      const sessionLogs  = logsBySession.get(s.id) ?? [];
      const correctCount = sessionLogs.filter((l) => l.correct).length;
      return {
        sessionId:    s.id,
        totalCards:   s.completedCount,
        correctCount,
        wrongCount:   s.completedCount - correctCount,
        accuracy:     s.completedCount > 0 ? Math.round((correctCount / s.completedCount) * 100) : 0,
        durationSec:  s.timeSpentSec,
      };
    });

    const totalDurationSec = sessionList.reduce((sum, s) => sum + s.durationSec, 0);
    const totalCards       = sessionList.reduce((sum, s) => sum + s.totalCards, 0);
    const totalCorrect     = sessionList.reduce((sum, s) => sum + s.correctCount, 0);

    return {
      date:           startOfDay.toISOString().slice(0, 10),
      sessionCount:   sessions.length,
      totalCards,
      totalCorrect,
      totalWrong:     totalCards - totalCorrect,
      totalDurationSec,
      avgDurationSec: sessions.length > 0 ? Math.round(totalDurationSec / sessions.length) : 0,
      sessions:       sessionList,
    };
  }

  // ─── Talaffuz: ElevenLabs bilan to'ldirish ──────────────────────────────────

  /** So'z talaffuzini fonda yaratadi va `voice_file_id` ga yozadi. Xato — faqat log. */
  private voiceWordInBackground(wordId: string, text: string): void {
    void this.ttsService
      .generate(text, 'vocabulary')
      .then((voiceFileId) => (voiceFileId ? this.wordRepo.update(wordId, { voiceFileId }) : undefined))
      .catch((err) => this.logger.warn(`So'z talaffuzi yozilmadi (${wordId}): ${(err as Error).message}`));
  }

  /** Yangi inglizcha so'zlar talaffuzi — ketma-ket (provayderga bosim tushmasin), javobni kutdirmaydi */
  voiceInBackground(words: Vocabulary[]): void {
    if (!words.length) return;
    void (async () => {
      for (const w of words) {
        try {
          const voiceFileId = await this.ttsService.generate(w.word, 'vocabulary');
          if (voiceFileId) await this.wordRepo.update(w.id, { voiceFileId });
        } catch {
          /* talaffuz keyin `admin/regenerate-tts` bilan to'ldiriladi */
        }
      }
    })();
  }

  // ─── Ma'nolar orasidagi bog'lanish (sinonim / antonim) ──────────────────────

  /**
   * Ma'no kalitlari → bog'lanishlar (teacher uchun, cheklovsiz). Har bog'langan ma'noning
   * faol to'plamdagi eng oldingi dars nusxasi ko'rsatiladi; bazadan o'chgan ma'no `pairId: null`.
   */
  async linksFor(keys: string[]): Promise<Map<string, TeacherLink[]>> {
    const out = new Map<string, TeacherLink[]>();
    const uniq = [...new Set(keys)];
    if (!uniq.length) return out;
    const rows: { id: string; a_key: string; b_key: string; kind: VocabLinkKind }[] = await this.pairRepo.manager.query(
      `SELECT id, a_key, b_key, kind FROM vocabulary_meaning_links
        WHERE a_key = ANY($1::text[]) OR b_key = ANY($1::text[]) ORDER BY created_at`,
      [uniq],
    );
    if (!rows.length) return out;
    const targets = await this.resolveMeanings([...new Set(rows.flatMap((r) => [r.a_key, r.b_key]))]);
    for (const k of uniq) {
      const list: TeacherLink[] = [];
      for (const r of rows) {
        if (r.a_key !== k && r.b_key !== k) continue;
        const other = r.a_key === k ? r.b_key : r.a_key;
        const t = targets.get(other);
        const [w, tr] = other.split('|');
        list.push({
          id: r.id, kind: r.kind, key: other, pairId: t?.pairId ?? null,
          word: t?.word ?? w, translation: t?.translation ?? tr ?? '', lessonId: t?.lessonId ?? null, lessonCode: t?.lessonCode ?? null,
        });
      }
      if (list.length) out.set(k, list);
    }
    return out;
  }

  /** Ma'no kalitlari → faol to'plamdagi eng oldingi nusxa (juftlik, so'z, tarjima, dars kodi) */
  async resolveMeanings(keys: string[]) {
    const out = new Map<string, { pairId: string; word: string; translation: string; lessonId: string | null; lessonCode: string | null }>();
    if (!keys.length) return out;
    const rows: any[] = await this.pairRepo.manager.query(
      `SELECT DISTINCT ON (x.mk) x.* FROM (
         SELECT ${MEANING_KEY_SQL()} AS mk, r.id AS pair_id, src.word, trg.word AS translation, src.lesson_id,
                CASE WHEN l.id IS NULL THEN NULL WHEN u.number IS NULL THEN l.order_index::text
                     ELSE u.number::text || '.' || l.order_index::text END AS code,
                u.number AS u_no, l.order_index AS l_no
           FROM vocabulary_relations r
           JOIN vocabularys src ON src.id = r.vocabulary_id AND src.lang = 'en'
           JOIN vocabularys trg ON trg.id = r.translation_id
           LEFT JOIN lessons l ON l.id = src.lesson_id
           LEFT JOIN units u ON u.id = l.unit_id
          WHERE (src.lesson_id IS NULL OR src.set_no = l.vocab_set_no)
            AND ${MEANING_KEY_SQL()} = ANY($1::text[])
       ) x
       ORDER BY x.mk, x.u_no NULLS LAST, x.l_no NULLS LAST`,
      [keys],
    );
    for (const r of rows) out.set(r.mk, { pairId: r.pair_id, word: r.word, translation: r.translation, lessonId: r.lesson_id ?? null, lessonCode: r.code ?? null });
    return out;
  }

  /**
   * Talaffuzi yo'q, eski Google TTS bilan yaratilgan (`/uploads/tts/` dan boshqa) YOKI joriy «Lug'at ovozi»dan
   * boshqa ovozda yoki boshqa modelda (masalan eski flash) yaratilgan inglizcha so'zlar qayta ovozlashtiriladi. `lessonId` berilsa — faqat shu dars so'zlari.
   * Bir xil so'z keshdan olinadi — kredit qayta sarflanmaydi.
   */
  async regenerateMissingTts(lessonId?: string): Promise<{ total: number; success: number; failed: number }> {
    const qb = this.wordRepo
      .createQueryBuilder('w')
      .where('w.lang = :lang', { lang: 'en' })
      .andWhere(
        `(w.voiceFileId IS NULL OR w.voiceFileId NOT LIKE '/uploads/tts/%'
          OR NOT EXISTS (SELECT 1 FROM tts_audio ta WHERE ta.url = w.voiceFileId AND ta.voice_id = :voiceId
                          AND ta.model_id = :modelId))`,
        { voiceId: await this.ttsService.voiceFor('vocabulary'), modelId: this.ttsService.modelId },
      );
    if (lessonId) qb.andWhere('w.lessonId = :lessonId', { lessonId });
    const words = await qb.getMany();

    let success = 0;
    let failed  = 0;

    // 4 ta parallel — 70 so'zli dars ~20 s da tugaydi (so'rov Nginx/brauzer timeout'iga yetmasin)
    let next = 0;
    const worker = async () => {
      while (next < words.length) {
        const word = words[next++];
        const voiceFileId = await this.ttsService.generate(word.word, 'vocabulary');
        if (voiceFileId) {
          await this.wordRepo.update(word.id, { voiceFileId });
          success++;
        } else {
          failed++;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, words.length) }, worker));

    return { total: words.length, success, failed };
  }

}
