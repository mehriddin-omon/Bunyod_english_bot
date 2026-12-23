import { ExerciseDocument } from 'src/common/core/entitys/exercise-document.entity';
import { Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { LESSON_BLOCKS_CACHE } from 'src/modules/lessons/lessons.service';
import { GrammarContent } from 'src/common/core/entitys/grammar-content.entity';
import { ReadingContent } from 'src/common/core/entitys/reading-content.entity';
import { ListeningContent } from 'src/common/core/entitys/listening-content.entity';
import { ListeningTranscript } from 'src/common/core/entitys/listening-transcript.entity';
import { QuizContent } from 'src/common/core/entitys/quiz-content.entity';
import { Exercise } from 'src/common/core/entitys/exercise.entity';
import { ExerciseItem, ExerciseOption } from 'src/common/core/entitys/exercise-item.entity';
import { LESSON_VIDEO_SECTIONS, LessonVideo, type LessonVideoSection } from 'src/common/core/entitys/lesson-video.entity';
import { GRAMMAR_SCREEN_ORDER } from 'src/common/utils/grammar-exercise-order';
import { LessonSpeakingTask } from 'src/common/core/entitys/lesson-speaking-task.entity';
import { LessonWritingTask } from 'src/common/core/entitys/lesson-writing-task.entity';
import {
  assertKind,
  defaultItems,
  mapWritingTask,
  sanitizeGenre,
  sanitizeItems,
  sanitizeText,
} from 'src/common/utils/writing-task';
import {
  assertTaskValid,
  clampInt,
  mapSpeakingTask,
  sanitizeParts,
  examQuestions,
} from 'src/common/utils/speaking-task';
import { mapLessonVideo, parseYoutubeId, sanitizeChapters } from 'src/common/utils/lesson-video';
import { removeUploadFile } from 'src/common/utils/upload-file';
import { TeacherLessonsService } from './teacher-lessons.service';
import { TtsService } from 'src/modules/tts/tts.service';
import { readingSentences } from 'src/common/utils/reading-sentences';
import { readingSpeechText, readingTtsOn } from 'src/common/utils/exercise-templates';
import { QuestionType, QuizExerciseType, StudentAnswerBlockType } from 'src/common/utils/enum';

function fromQuestionType(type: QuestionType | string): string {
  if (type === QuestionType.multiple_choice) return 'mcq';
  return type;
}

interface AddExerciseDto {
  title?: string;
  instructions?: string;
  exerciseType: string;
  settings?: Record<string, any> | null;
  /** Universal muharrir qoralama ekrandan yaratsa — 'draft' (berilmasa 'published', eski oqim o'zgarmaydi) */
  status?: 'draft' | 'published';
}
interface UpdateExerciseDto {
  title?: string;
  instructions?: string;
  exerciseType?: string;
  settings?: Record<string, any> | null;
}
interface AddItemDto {
  itemText: string;
  correctAnswer: string;
  options?: ExerciseOption[] | null;
  imageUrl?: string | null;
  explanation?: string | null;
  meta?: Record<string, any> | null;
}
interface UpdateItemDto {
  itemText?: string;
  correctAnswer?: string;
  options?: ExerciseOption[] | null;
  imageUrl?: string | null;
  explanation?: string | null;
  meta?: Record<string, any> | null;
}
/** Qolipni bitta so'rovda saqlash: mashq + uning BARCHA elementlari (tartib bo'yicha) */
export interface SaveExerciseFullDto extends UpdateExerciseDto {
  items: (AddItemDto & { id?: string | null })[];
}

/** Video blokini saqlash (teacher → Video muharriri) */
export interface SaveVideoDto {
  title?: string;
  description?: string | null;
  source?: 'upload' | 'youtube';
  videoUrl?: string | null;
  durationSeconds?: number | null;
  thumbnailUrl?: string | null;
  chapters?: { t: number; label: string }[] | null;
  /** Qaysi bo'lim ichida ko'rinadi */
  section?: LessonVideoSection | null;
  /** Faqat grammar: mashq tushuntirish videosi — mashq kaliti (null — umumiy dars videosi) */
  exerciseKey?: string | null;
}

/** Speaking topshirig'ini saqlash (teacher → Speaking muharriri) */
export interface SaveSpeakingTaskDto {
  title?: string;
  kind?: 'questions' | 'monologue' | 'exam';
  instructions?: string | null;
  questions?: { q: string; starters?: string[] }[];
  /** Faqat `exam`: Part 1.1 / 1.2 / 2 / 3 qoliplari (`sanitizeParts`) */
  parts?: unknown[] | null;
  /** Faqat `exam`: avval yozib tayyorlanadi (B) yoki yozishsiz (A) */
  writeFirst?: boolean;
  hint?: { label: string; chips: { tone: string; text: string }[] } | null;
  sample?: { title: string; paragraphs: string[] } | null;
  maxSec?: number;
  minWords?: number;
}

/** Writing topshirig'ini saqlash (teacher → Writing tabi) */
export interface SaveWritingTaskDto {
  context?: string | null;
  sourceText?: string | null;
  genre?: string | null;
  items?: { no: string; title?: string; prompt?: string; minWords?: number; maxWords?: number; sample?: string | null }[];
}

/** settings/meta — faqat oddiy JSON obyekt (massiv yoki satr emas) */
const asObject = (v: unknown): Record<string, any> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null;

@Injectable()
export class BlocksService {
  constructor(
    @InjectRepository(GrammarContent)
    private readonly grammarRepo: Repository<GrammarContent>,

    @InjectRepository(ReadingContent)
    private readonly readingRepo: Repository<ReadingContent>,

    @InjectRepository(ListeningContent)
    private readonly listeningRepo: Repository<ListeningContent>,

    @InjectRepository(ListeningTranscript)
    private readonly listeningTranscriptRepo: Repository<ListeningTranscript>,

    @InjectRepository(QuizContent)
    private readonly quizRepo: Repository<QuizContent>,

    @InjectRepository(Exercise)
    private readonly exerciseRepo: Repository<Exercise>,

    @InjectRepository(ExerciseDocument)
    private readonly docRepo: Repository<ExerciseDocument>,

    @InjectRepository(ExerciseItem)
    private readonly itemRepo: Repository<ExerciseItem>,

    @InjectRepository(LessonVideo)
    private readonly videoRepo: Repository<LessonVideo>,

    @InjectRepository(LessonSpeakingTask)
    private readonly speakingRepo: Repository<LessonSpeakingTask>,

    @InjectRepository(LessonWritingTask)
    private readonly writingRepo: Repository<LessonWritingTask>,

    private readonly lessonsSvc: TeacherLessonsService,

    // Reading ovozi (2026-12): matn saqlanganda gapma-gap «Reading ovozi» bilan fonda yaratiladi
    private readonly tts: TtsService,
  ) {}

  private readonly logger = new Logger(BlocksService.name);

  /**
   * Qolib mashqining ovozlashtiriladigan matni (R1 bo'sh joyli matn, R2/R3 matnlar, R4/R5 `passage`) —
   * «Ovozlashtirish» o'chiq bo'lsa bo'sh. Qoida yagona: `readingSpeechText` / `readingTtsOn` (exercise-templates.ts).
   */
  private static speechOf(
    ex: { exerciseType: string; settings: Record<string, any> | null },
    items: { itemText: string; correctAnswer: string; meta?: any }[] | null | undefined,
  ): string {
    const settings = ex.settings as any;
    if (!readingTtsOn(ex.exerciseType, settings)) return '';
    return readingSpeechText(ex.exerciseType, settings, (items ?? []).map((i) => ({ itemText: i.itemText ?? '', correctAnswer: i.correctAnswer ?? '', meta: i.meta ?? null })));
  }

  /** Reading matnini fonda ovozlashtirish — javobni kutdirmaydi, xato saqlashni to'xtatmaydi */
  private voiceReadingInBackground(text: string | null | undefined, createdBy: string | null = null): void {
    const sentences = readingSentences(text);
    if (!sentences.length || !this.tts.enabled) return;
    void this.tts
      .voiceMany(sentences, 'reading', createdBy)
      .then((r) => {
        if (r.failed) this.logger.warn(`Reading ovozi: ${r.failed}/${r.total} gap yaratilmadi`);
      })
      .catch((err) => this.logger.warn(`Reading ovozi yaratilmadi: ${(err as Error).message}`));
  }

  /**
   * «Audioni yaratish» (reading muharriri): darsdagi BARCHA reading matnlari (reading qismlari + R4/R5 qolib matnlari)
   * joriy «Reading ovozi»da yaratiladi, 4 ta parallel. Bor fayllar keshdan — kredit qayta sarflanmaydi.
   */
  async generateReadingAudio(lessonId: string, userId: string | null) {
    await this.lessonsSvc.verifyLesson(lessonId);
    if (!this.tts.enabled) throw new BadRequestException('Serverda ElevenLabs kaliti sozlanmagan');
    const [parts, exercises] = await Promise.all([
      this.readingRepo.find({ where: { lessonId } }),
      this.exerciseRepo.find({ where: { lessonId, ownerBlockType: StudentAnswerBlockType.reading }, relations: ['items'] }),
    ]);
    const texts = [...parts.map((p) => p.textContent), ...exercises.map((e) => BlocksService.speechOf(e, e.items))]
      .filter((t) => !!t && !!t.trim());
    const sentences = [...new Set(texts.flatMap((t) => readingSentences(t)))];
    const r = await this.tts.voiceMany(sentences, 'reading', userId);
    return { ...r, texts: texts.length };
  }

  /** Ro'yxat uchun: Reading mashqida matn bo'lsa «Ovozlashtirish» holati, aks holda null */
  private static ttsStateOf(e: Exercise): boolean | null {
    if (e.ownerBlockType !== StudentAnswerBlockType.reading) return null;
    const settings = e.settings as any;
    const text = readingSpeechText(e.exerciseType, settings, (e.items ?? []).map((i) => ({ itemText: i.itemText ?? '', correctAnswer: i.correctAnswer ?? '', meta: i.meta ?? null })));
    return text ? readingTtsOn(e.exerciseType, settings) : null;
  }

  /**
   * «Qayta ovozlashtirish» (mashq sahifasi): shu mashq matni joriy «Reading ovozi»da QAYTA yaratiladi
   * (bor fayl ham — yomon chiqqan ovozni tuzatish uchun). Saqlangan holat bo'yicha ishlaydi.
   */
  async revoiceExercise(lessonId: string, blockId: string, exerciseId: string, userId: string | null, enable = false) {
    const owner = await this.requireOwner(lessonId, blockId);
    if (owner.type !== StudentAnswerBlockType.reading) throw new BadRequestException('Faqat Reading mashqlari ovozlashtiriladi');
    if (!this.tts.enabled) throw new BadRequestException('Serverda ElevenLabs kaliti sozlanmagan');
    const ex = await this.exerciseRepo.findOne({ where: { id: exerciseId, ownerBlockId: blockId }, relations: ['items'] });
    if (!ex) throw new NotFoundException('Mashq topilmadi');
    if (!readingTtsOn(ex.exerciseType, ex.settings as any)) {
      // Ro'yxatdagi «Ovozlashtirish» tugmasi: yoqib, darhol yaratadi
      if (!enable) throw new BadRequestException("«Ovozlashtirish» o'chiq — avval yoqib, saqlang");
      ex.settings = { ...((ex.settings as object) ?? {}), tts: true } as any;
      const { items: _items, ...plain } = ex;
      await this.exerciseRepo.save(plain);
      LESSON_BLOCKS_CACHE.delete(lessonId);
    }
    const sentences = readingSentences(BlocksService.speechOf(ex, ex.items));
    if (!sentences.length) throw new BadRequestException("Bu mashqda ovozlashtiriladigan matn yo'q");
    return this.tts.voiceMany(sentences, 'reading', userId, 4, true);
  }

  // ─── Owner rezolvatsiyasi (polimorf: blockId → qaysi kontent turi) ────

  private async resolveOwner(blockId: string): Promise<{ type: StudentAnswerBlockType; lessonId: string }> {
    const quiz = await this.quizRepo.findOne({ where: { id: blockId } });
    if (quiz) return { type: StudentAnswerBlockType.quiz, lessonId: quiz.lessonId };

    const reading = await this.readingRepo.findOne({ where: { id: blockId } });
    if (reading) return { type: StudentAnswerBlockType.reading, lessonId: reading.lessonId };

    const listening = await this.listeningRepo.findOne({ where: { id: blockId } });
    if (listening) return { type: StudentAnswerBlockType.listening, lessonId: listening.lessonId };

    const grammar = await this.grammarRepo.findOne({ where: { id: blockId } });
    if (grammar) return { type: StudentAnswerBlockType.grammar, lessonId: grammar.lessonId };

    throw new NotFoundException('Blok topilmadi');
  }

  /** Blok shu darsnikimi (ExerciseDocumentsService ham ishlatadi) */
  async requireOwner(lessonId: string, blockId: string) {
    const owner = await this.resolveOwner(blockId);
    if (owner.lessonId !== lessonId) throw new NotFoundException('Blok topilmadi');
    return owner;
  }

  private mapExercise(e: Exercise) {
    return {
      id: e.id,
      title: e.title,
      instructions: e.instructions,
      exerciseType: e.exerciseType,
      settings: e.settings ?? null,
      orderIndex: e.orderIndex,
      /** 'draft' — o'quvchiga chiqmaydi (2026-12-19) */
      status: e.status ?? 'published',
      items: (e.items ?? [])
        .slice()
        .sort((a, b) => a.orderIndex - b.orderIndex)
        .map((i) => this.mapItem(i)),
    };
  }

  private mapItem(i: ExerciseItem) {
    return {
      id: i.id,
      itemText: i.itemText,
      correctAnswer: i.correctAnswer,
      options: i.options ?? null,
      imageUrl: i.imageUrl,
      explanation: i.explanation,
      meta: i.meta ?? null,
      orderIndex: i.orderIndex,
    };
  }

  private assertType(type: string | undefined) {
    if (!Object.values(QuizExerciseType).includes(type as QuizExerciseType)) {
      throw new BadRequestException("Noto'g'ri mashq turi");
    }
  }

  private async exerciseSummary(ownerType: StudentAnswerBlockType, blockId: string) {
    const [exercises, docs] = await Promise.all([
      this.exerciseRepo.find({
        where: { ownerBlockType: ownerType, ownerBlockId: blockId },
        relations: ['items'],
        // Teng orderIndex bo'lsa (eski ma'lumotda takrorlar bor) — yaratilish tartibi: veb va ilova bir xil ko'rsatadi
        order: { orderIndex: 'ASC', createdAt: 'ASC' },
      }),
      this.docRepo.find({
        where: { blockId },
        select: ['id', 'screen', 'title', 'status', 'synced', 'position', 'createdAt', 'updatedAt'],
        order: { createdAt: 'ASC' },
      }),
    ]);
    const docScreens = new Set(docs.map((d) => d.screen));
    const screenOf = (e: Exercise) => {
      const sc = (e.settings as { screen?: unknown } | null)?.screen;
      if (typeof sc === 'string') return sc;
      // Eski mashq muharrirda chala saqlangan: hujjat kaliti `ex-<id>`, mashqda kalit hali yo'q
      return docScreens.has(`ex-${e.id}`) ? `ex-${e.id}` : null;
    };
    const screens = new Set(exercises.map(screenOf).filter(Boolean));
    return {
      exerciseCount: exercises.length,
      itemCount: exercises.reduce((sum, e) => sum + (e.items?.length ?? 0), 0),
      /** Savol raqamlari soni (namuna qatorlari sanalmaydi) — test konstruktoridagi oraliqlar uchun */
      questionCount: exercises.reduce((sum, e) => sum + (e.items ?? []).filter((i) => !i.meta?.example).length, 0),
      exerciseTypes: [...new Set(exercises.map((e) => e.exerciseType))],
      /** Har mashq tartib bo'yicha (birlashtirilmaydi): tur + bo'lim qolibi — test konstruktoridagi qism ro'yxati uchun */
      exerciseKinds: exercises.map((e) => ({
        type: e.exerciseType,
        preset: typeof (e.settings as { preset?: unknown } | null)?.preset === 'string' ? (e.settings as { preset: string }).preset : null,
      })),
      /** Dars muharriri ro'yxati: har mashq qatori (Ochish → mashq sahifasi) */
      list: exercises.map((e) => ({
        id: e.id,
        type: e.exerciseType,
        preset: typeof (e.settings as { preset?: unknown } | null)?.preset === 'string' ? (e.settings as { preset: string }).preset : null,
        title: e.title ?? null,
        questionCount: (e.items ?? []).filter((i) => !i.meta?.example).length,
        hasAudio: !!(e.settings as { audioUrl?: unknown } | null)?.audioUrl,
        /** Reading ovozi: true/false — «Ovozlashtirish» holati; null — ovozlashtiriladigan matn yo'q (yoki Reading emas) */
        tts: BlocksService.ttsStateOf(e),
        /** Tashqi holat (2026-12-19) va universal muharrir ekrani */
        status: e.status ?? 'published',
        screen: screenOf(e),
      })),
      /** Universal muharrir hujjatlari: holat/«chala» belgisi; `orphan` — hali mashqi yo'q (faqat hujjat) */
      documents: docs.map((d) => ({
        screen: d.screen,
        title: d.title,
        status: d.status,
        synced: d.synced,
        position: d.position ?? null,
        updatedAt: d.updatedAt,
        orphan: !screens.has(d.screen),
      })),
    };
  }

  // ─── Block CRUD ───────────────────────────────────────────────

  async getBlocks(lessonId: string) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const [grammar, reading, listening, quiz, videos, speakings, writings] = await Promise.all([
      this.grammarRepo.find({ where: { lessonId }, order: { createdAt: 'ASC' } }),
      this.readingRepo.find({ where: { lessonId }, order: { orderIndex: 'ASC' } }),
      this.listeningRepo.find({ where: { lessonId }, order: { orderIndex: 'ASC' } }),
      this.quizRepo.find({ where: { lessonId }, order: { orderIndex: 'ASC' } }),
      this.videoRepo.find({ where: { lessonId }, order: { orderIndex: 'ASC' } }),
      this.speakingRepo.find({ where: { lessonId } }),
      this.writingRepo.find({ where: { lessonId } }),
    ]);

    const [grammarEx, readingEx, listeningEx, quizEx] = await Promise.all([
      Promise.all(grammar.map((g) => this.exerciseSummary(StudentAnswerBlockType.grammar, g.id))),
      Promise.all(reading.map((r) => this.exerciseSummary(StudentAnswerBlockType.reading, r.id))),
      Promise.all(listening.map((l) => this.exerciseSummary(StudentAnswerBlockType.listening, l.id))),
      Promise.all(quiz.map((q) => this.exerciseSummary(StudentAnswerBlockType.quiz, q.id))),
    ]);

    // O'qituvchi belgilagan tartib: orderIndex (grammar doim birinchi), teng bo'lsa createdAt
    const sortMeta = new Map<string, { idx: number; created: number }>();
    grammar.forEach((g) => sortMeta.set(g.id, { idx: -1, created: +new Date(g.createdAt) }));
    reading.forEach((r) => sortMeta.set(r.id, { idx: r.orderIndex ?? 0, created: +new Date(r.createdAt) }));
    listening.forEach((l) => sortMeta.set(l.id, { idx: l.orderIndex ?? 0, created: +new Date(l.createdAt) }));
    quiz.forEach((q) => sortMeta.set(q.id, { idx: q.orderIndex ?? 0, created: +new Date(q.createdAt) }));
    videos.forEach((v) => sortMeta.set(v.id, { idx: v.orderIndex ?? 0, created: +new Date(v.createdAt) }));
    speakings.forEach((s) => sortMeta.set(s.id, { idx: s.orderIndex ?? 0, created: +new Date(s.createdAt) }));
    writings.forEach((w) => sortMeta.set(w.id, { idx: w.orderIndex ?? 0, created: +new Date(w.createdAt) }));

    return [
      ...videos.map((v) => ({ id: v.id, type: 'video', order: v.orderIndex, video: mapLessonVideo(v) })),
      ...speakings.map((s) => ({ id: s.id, type: 'speaking', order: s.orderIndex, speaking: mapSpeakingTask(s) })),
      ...writings.map((w) => ({ id: w.id, type: 'writing', order: w.orderIndex, writing: mapWritingTask(w) })),
      ...grammar.map((g, i) => ({ id: g.id, type: 'grammar', grammarPage: g.pageName, layout: g.layout ?? null, exercises: grammarEx[i] })),
      ...reading.map((r, i) => ({
        id: r.id,
        type: 'reading',
        order: r.orderIndex,
        reading: { title: r.title, content: r.textContent, wordCount: r.wordCount, instructions: r.instructions ?? null },
        exercises: readingEx[i],
      })),
      ...listening.map((l, i) => ({
        id: l.id,
        type: 'listening',
        order: l.orderIndex,
        listening: {
          title: l.title,
          audioUrl: l.fileId || null,
          imageUrl: l.imageUrl,
          duration: l.durationSeconds,
          trackCode: l.trackCode,
          speakers: l.speakers,
          instructions: l.instructions ?? null,
        },
        exercises: listeningEx[i],
      })),
      ...quiz.map((q, i) => ({
        id: q.id,
        type: 'quiz',
        order: q.orderIndex,
        quiz: { title: q.title, exerciseCount: quizEx[i].exerciseCount, itemCount: quizEx[i].itemCount, instructions: q.instructions ?? null },
        exercises: quizEx[i],
      })),
    ].sort((a, b) => {
      const A = sortMeta.get(a.id)!;
      const B = sortMeta.get(b.id)!;
      return A.idx - B.idx || A.created - B.created;
    });
  }

  /** Yangi blok darsning OXIRIGA qo'shiladi: tartib raqami — barcha tartiblanadigan bloklar ichida eng kattasidan keyin */
  private async nextOrderIndex(lessonId: string): Promise<number> {
    const [r, l, q, v, s, w] = await Promise.all([
      this.readingRepo.maximum('orderIndex', { lessonId }),
      this.listeningRepo.maximum('orderIndex', { lessonId }),
      this.quizRepo.maximum('orderIndex', { lessonId }),
      this.videoRepo.maximum('orderIndex', { lessonId }),
      this.speakingRepo.maximum('orderIndex', { lessonId }),
      this.writingRepo.maximum('orderIndex', { lessonId }),
    ]);
    const max = Math.max(r ?? -1, l ?? -1, q ?? -1, v ?? -1, s ?? -1, w ?? -1);
    return max + 1;
  }

  async addBlock(
    lessonId: string,
    dto: { type: string; grammarPage?: string; title?: string; textContent?: string; fileId?: string; kind?: string },
  ) {
    await this.lessonsSvc.verifyLesson(lessonId);

    if (dto.type === 'grammar') {
      const g = await this.grammarRepo.save(
        this.grammarRepo.create({ lessonId, pageName: dto.grammarPage ?? '' }),
      );
      return { id: g.id, type: 'grammar', grammarPage: g.pageName };
    }

    if (dto.type === 'reading') {
      const count = await this.nextOrderIndex(lessonId);
      const r = await this.readingRepo.save(
        this.readingRepo.create({ lessonId, title: dto.title ?? '', textContent: dto.textContent ?? '', orderIndex: count }),
      );
      return { id: r.id, type: 'reading', title: r.title, orderIndex: r.orderIndex };
    }

    if (dto.type === 'listening') {
      const count = await this.nextOrderIndex(lessonId);
      const l = await this.listeningRepo.save(
        this.listeningRepo.create({ lessonId, title: dto.title ?? '', fileId: dto.fileId ?? '', orderIndex: count }),
      );
      return { id: l.id, type: 'listening', title: l.title, fileId: l.fileId, orderIndex: l.orderIndex };
    }

    if (dto.type === 'quiz') {
      // Bir darsda faqat bitta quiz bloki bo'ladi — mavjud bo'lsa o'shani qaytaramiz
      const existing = await this.quizRepo.findOne({ where: { lessonId } });
      if (existing) {
        const summary = await this.exerciseSummary(StudentAnswerBlockType.quiz, existing.id);
        return {
          id: existing.id,
          type: 'quiz',
          order: existing.orderIndex,
          quiz: { title: existing.title, exerciseCount: summary.exerciseCount, itemCount: summary.itemCount },
        };
      }
      const q = await this.quizRepo.save(
        this.quizRepo.create({ lessonId, title: 'Quiz', orderIndex: await this.nextOrderIndex(lessonId) }),
      );
      return { id: q.id, type: 'quiz', order: q.orderIndex, quiz: { title: q.title, exerciseCount: 0, itemCount: 0 } };
    }

    if (dto.type === 'video') {
      const v = await this.videoRepo.save(
        this.videoRepo.create({ lessonId, title: dto.title ?? '', orderIndex: await this.nextOrderIndex(lessonId) }),
      );
      return { id: v.id, type: 'video', order: v.orderIndex, video: mapLessonVideo(v) };
    }

    if (dto.type === 'speaking') {
      // Bir darsda bitta speaking topshirig'i — o'quvchi ishi ham darsga bitta (speaking_submissions)
      const existing = await this.speakingRepo.findOne({ where: { lessonId } });
      if (existing) return { id: existing.id, type: 'speaking', order: existing.orderIndex, speaking: mapSpeakingTask(existing) };
      const t = await this.speakingRepo.save(
        this.speakingRepo.create({ lessonId, title: dto.title ?? '', orderIndex: await this.nextOrderIndex(lessonId) }),
      );
      return { id: t.id, type: 'speaking', order: t.orderIndex, speaking: mapSpeakingTask(t) };
    }

    if (dto.type === 'writing') {
      // Darsda bitta Part 1 va bitta Part 2 — mavjud bo'lsa o'shani qaytaramiz
      const kind = assertKind(dto.kind ?? 'part1');
      const existing = await this.writingRepo.findOne({ where: { lessonId, kind } });
      if (existing) return { id: existing.id, type: 'writing', order: existing.orderIndex, writing: mapWritingTask(existing) };
      const t = await this.writingRepo.save(
        this.writingRepo.create({
          lessonId,
          kind,
          items: defaultItems(kind),
          genre: kind === 'part2' ? 'forum' : null,
          orderIndex: await this.nextOrderIndex(lessonId),
        }),
      );
      return { id: t.id, type: 'writing', order: t.orderIndex, writing: mapWritingTask(t) };
    }

    throw new BadRequestException("Noto'g'ri blok turi");
  }

  async deleteBlock(lessonId: string, blockId: string) {
    await this.lessonsSvc.verifyLesson(lessonId);

    const grammar = await this.grammarRepo.findOne({ where: { id: blockId, lessonId } });
    if (grammar) {
      await this.exerciseRepo.delete({ ownerBlockType: StudentAnswerBlockType.grammar, ownerBlockId: blockId });
      await this.docRepo.delete({ blockId });
      await this.grammarRepo.remove(grammar);
      return { message: "O'chirildi" };
    }

    const reading = await this.readingRepo.findOne({ where: { id: blockId, lessonId } });
    if (reading) {
      await this.exerciseRepo.delete({ ownerBlockType: StudentAnswerBlockType.reading, ownerBlockId: blockId });
      await this.docRepo.delete({ blockId });
      await this.readingRepo.remove(reading);
      return { message: "O'chirildi" };
    }

    const listening = await this.listeningRepo.findOne({ where: { id: blockId, lessonId } });
    if (listening) {
      await this.exerciseRepo.delete({ ownerBlockType: StudentAnswerBlockType.listening, ownerBlockId: blockId });
      await this.docRepo.delete({ blockId });
      await this.listeningRepo.remove(listening);
      return { message: "O'chirildi" };
    }

    const speaking = await this.speakingRepo.findOne({ where: { id: blockId, lessonId } });
    if (speaking) {
      // O'quvchilarning topshirgan ishlari (speaking_submissions) o'chmaydi — teacher panelda baholanaveradi
      await this.speakingRepo.remove(speaking);
      return { message: "O'chirildi" };
    }

    const writing = await this.writingRepo.findOne({ where: { id: blockId, lessonId } });
    if (writing) {
      // O'quvchilar ishlari (writing_submissions) qoladi — task_id NULL bo'ladi, baholanaveradi
      await this.writingRepo.remove(writing);
      return { message: "O'chirildi" };
    }

    const video = await this.videoRepo.findOne({ where: { id: blockId, lessonId } });
    if (video) {
      await this.videoRepo.remove(video);
      this.removeVideoFiles(video);
      return { message: "O'chirildi" };
    }

    const quiz = await this.quizRepo.findOne({ where: { id: blockId, lessonId } });
    if (quiz) {
      await this.exerciseRepo.delete({ ownerBlockType: StudentAnswerBlockType.quiz, ownerBlockId: blockId });
      await this.docRepo.delete({ blockId });
      await this.quizRepo.remove(quiz);
      return { message: "O'chirildi" };
    }

    throw new NotFoundException('Blok topilmadi');
  }

  async reorderBlocks(lessonId: string, blockIds: string[]) {
    await this.lessonsSvc.verifyLesson(lessonId);
    await Promise.all(
      blockIds.map(async (id, idx) => {
        await this.readingRepo.update({ id, lessonId }, { orderIndex: idx }).catch(() => {});
        await this.listeningRepo.update({ id, lessonId }, { orderIndex: idx }).catch(() => {});
        await this.quizRepo.update({ id, lessonId }, { orderIndex: idx }).catch(() => {});
        await this.videoRepo.update({ id, lessonId }, { orderIndex: idx }).catch(() => {});
        await this.speakingRepo.update({ id, lessonId }, { orderIndex: idx }).catch(() => {});
        await this.writingRepo.update({ id, lessonId }, { orderIndex: idx }).catch(() => {});
      }),
    );
    return { message: 'Tartib saqlandi' };
  }

  // ─── Grammar ──────────────────────────────────────────────────

  async updateGrammarPage(lessonId: string, blockId: string, pageName: string) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const g = await this.grammarRepo.findOne({ where: { id: blockId, lessonId } });
    if (!g) throw new NotFoundException('Grammar blok topilmadi');
    // Bo'sh satr — qoida kartalari olib tashlandi (faqat mashqlar / videolar qoladi)
    g.pageName = (pageName ?? '').trim();
    const saved = await this.grammarRepo.save(g);
    LESSON_BLOCKS_CACHE.delete(lessonId); // o'quvchi keshi darhol yangilansin
    return { id: saved.id, type: 'grammar', grammarPage: saved.pageName, layout: saved.layout ?? null };
  }

  async updateGrammarLayout(lessonId: string, blockId: string, layout: string[]) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const g = await this.grammarRepo.findOne({ where: { id: blockId, lessonId } });
    if (!g) throw new NotFoundException('Grammar blok topilmadi');
    if (!Array.isArray(layout) || layout.length > 500) throw new BadRequestException("Tartib noto'g'ri");
    const ok = /^(rules|v:[0-9a-f-]{36}|ex:[0-9a-f-]{36})$/i;
    const clean = [...new Set(layout.filter((t) => typeof t === 'string' && ok.test(t)))];
    g.layout = clean.length ? clean : null;
    await this.grammarRepo.save(g);
    LESSON_BLOCKS_CACHE.delete(lessonId);
    return { id: g.id, layout: g.layout };
  }

  // ─── Reading ──────────────────────────────────────────────────

  async getReading(lessonId: string, blockId: string) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const content = await this.readingRepo.findOne({ where: { id: blockId, lessonId } });
    if (!content) return { blockId, title: null, text: null, content: null, wordCount: null, questions: [], exercises: [] };
    const exercises = await this.getExercises(lessonId, blockId);
    return {
      id: content.id,
      title: content.title,
      author: content.author,
      // Teacher UI `text` kalitini o'qiydi; `content` legacy uchun qoldirildi.
      text: content.textContent,
      content: content.textContent,
      wordCount: content.wordCount,
      readTimeMinutes: content.readingTimeMinutes,
      cefrLevel: content.cefrLevel,
      highlights: content.highlights ?? [],
      instructions: content.instructions ?? null,
      // Savollar teacher UI formatida (mcq/true_false, options: string[]).
      questions: exercises.flatMap((e) => e.items.map((i) => this.toUiReadingQuestion(i, e.exerciseType))),
      exercises,
    };
  }

  /** ExerciseItem'ni reading teacher UI kutgan Question shakliga o'giradi. */
  private toUiReadingQuestion(
    i: { id: string; itemText: string; correctAnswer?: string | null; options?: ExerciseOption[] | null; explanation?: string | null; orderIndex: number },
    exerciseType: string,
  ) {
    const opts = (i.options ?? []).map((o) =>
      typeof o === 'string' ? { text: o, isCorrect: false } : { text: o.text, isCorrect: !!o.isCorrect },
    );
    const isMcq = exerciseType !== QuizExerciseType.true_false;
    const correctIdx = opts.findIndex((o) => o.isCorrect);
    return {
      id: i.id,
      type: isMcq ? 'mcq' : 'true_false',
      question: i.itemText,
      options: opts.map((o) => o.text),
      correctAnswer: isMcq ? (correctIdx >= 0 ? String(correctIdx) : '') : (i.correctAnswer ?? ''),
      explanation: i.explanation ?? undefined,
      // Legacy kalitlar
      questionText: i.itemText,
      questionType: exerciseType,
      correctExplanation: i.explanation,
      orderIndex: i.orderIndex,
    };
  }

  async saveReading(lessonId: string, blockId: string, dto: any) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const content = await this.readingRepo.findOne({ where: { id: blockId, lessonId } });
    if (!content) throw new NotFoundException('Reading blok topilmadi');
    if (dto.title !== undefined) content.title = dto.title;
    if (dto.author !== undefined) content.author = dto.author;
    const textChanged = dto.text !== undefined && dto.text !== content.textContent;
    if (dto.text !== undefined) {
      content.textContent = dto.text;
      content.wordCount = dto.text ? dto.text.split(/\s+/).filter(Boolean).length : null;
    }
    if (dto.readTimeMinutes !== undefined) content.readingTimeMinutes = dto.readTimeMinutes;
    if (dto.cefrLevel !== undefined) content.cefrLevel = dto.cefrLevel;
    if (dto.highlights !== undefined) content.highlights = dto.highlights;
    if (dto.instructions !== undefined) content.instructions = dto.instructions || null;
    const saved = await this.readingRepo.save(content);
    if (textChanged) this.voiceReadingInBackground(saved.textContent);
    return {
      id: saved.id,
      title: saved.title,
      author: saved.author,
      text: saved.textContent,
      content: saved.textContent,
      wordCount: saved.wordCount,
      readTimeMinutes: saved.readingTimeMinutes,
      cefrLevel: saved.cefrLevel,
      highlights: saved.highlights ?? [],
      instructions: saved.instructions ?? null,
    };
  }

  // ─── Listening ────────────────────────────────────────────────

  private matchTargetsMap(instructions: string | null): Record<string, string[]> {
    if (!instructions) return {};
    try {
      const parsed = JSON.parse(instructions);
      return parsed?.matchTargetsByItem ?? {};
    } catch {
      return {};
    }
  }

  async getListening(lessonId: string, blockId: string) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const content = await this.listeningRepo.findOne({ where: { id: blockId, lessonId }, relations: ['transcripts'] });
    if (!content) return { blockId, title: null, audioUrl: null, duration: null, questions: [], transcript: [], exercises: [] };
    const exercises = await this.getExercises(lessonId, blockId);
    const rawExercises = await this.exerciseRepo.find({ where: { ownerBlockType: StudentAnswerBlockType.listening, ownerBlockId: blockId } });
    const instructionsByExId = new Map(rawExercises.map((e) => [e.id, e.instructions]));

    return {
      id: content.id,
      title: content.title,
      audioUrl: content.fileId || null,
      imageUrl: content.imageUrl,
      instructions: content.instructions ?? null,
      duration: content.durationSeconds,
      trackCode: content.trackCode,
      speakers: content.speakers,
      orderIndex: content.orderIndex,
      transcript: (content.transcripts ?? [])
        .sort((a, b) => a.orderIndex - b.orderIndex)
        .map((t) => ({ speaker: t.speakerName, timeStart: t.timestampSec, text: t.textContent })),
      questions: exercises.flatMap((e) => {
        const targets = this.matchTargetsMap(instructionsByExId.get(e.id) ?? null);
        return e.items.map((i) => ({
          id: i.id,
          type: fromQuestionType(e.exerciseType),
          question: i.itemText,
          imageUrl: i.imageUrl,
          matchTargets: targets[i.id] ?? null,
          explanation: i.explanation,
          orderIndex: i.orderIndex,
          options: (i.options ?? []).map((o) =>
            typeof o === 'string'
              ? { text: o, imageUrl: null, matchKey: null, isCorrect: false }
              : { text: o.text, imageUrl: o.imageUrl ?? null, matchKey: o.matchKey ?? null, isCorrect: !!o.isCorrect },
          ),
        }));
      }),
      exercises,
    };
  }

  async saveListening(lessonId: string, blockId: string, dto: any) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const content = await this.listeningRepo.findOne({ where: { id: blockId, lessonId } });
    if (!content) throw new NotFoundException('Listening blok topilmadi');

    if (dto.title !== undefined) content.title = dto.title;
    if (dto.audioUrl !== undefined) content.fileId = dto.audioUrl ?? '';
    if (dto.fileId !== undefined) content.fileId = dto.fileId;
    if (dto.duration !== undefined) content.durationSeconds = dto.duration;
    if (dto.durationSeconds !== undefined) content.durationSeconds = dto.durationSeconds;
    if (dto.trackCode !== undefined) content.trackCode = dto.trackCode;
    if (dto.speakers !== undefined) content.speakers = dto.speakers;
    if (dto.imageUrl !== undefined) content.imageUrl = dto.imageUrl ?? null;
    if (dto.instructions !== undefined) content.instructions = dto.instructions || null;

    if (dto.transcript !== undefined) {
      await this.listeningTranscriptRepo.delete({ listeningId: content.id });
      if (Array.isArray(dto.transcript) && dto.transcript.length > 0) {
        await this.listeningTranscriptRepo.save(
          dto.transcript.map((t: any, idx: number) =>
            this.listeningTranscriptRepo.create({
              listeningId: content.id,
              speakerName: t.speaker ?? null,
              timestampSec: t.timeStart ?? null,
              textContent: t.text ?? '',
              orderIndex: idx,
            }),
          ),
        );
      }
    }

    const saved = await this.listeningRepo.save(content);
    return {
      id: saved.id,
      title: saved.title,
      audioUrl: saved.fileId || null,
      duration: saved.durationSeconds,
      trackCode: saved.trackCode,
      speakers: saved.speakers,
      instructions: saved.instructions ?? null,
    };
  }

  // ─── Speaking topshirig'i ───────────────────────────────────

  async getSpeakingTask(lessonId: string, blockId: string) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const t = await this.speakingRepo.findOne({ where: { id: blockId, lessonId } });
    if (!t) throw new NotFoundException('Speaking blok topilmadi');
    return { id: t.id, ...mapSpeakingTask(t) };
  }

  async saveSpeakingTask(lessonId: string, blockId: string, dto: SaveSpeakingTaskDto) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const t = await this.speakingRepo.findOne({ where: { id: blockId, lessonId } });
    if (!t) throw new NotFoundException('Speaking blok topilmadi');
    if (dto.title !== undefined) t.title = String(dto.title ?? '').trim().slice(0, 200);
    // 2026-11-28: teacher faqat milliy sertifikat formatini (Part 1.1–3) beradi — eski «savollar» / «monolog»
    // olib tashlangan; saqlangan har topshiriq imtihon formatiga o'tadi. Eski yozuvlar saqlanguncha avvalgidek ishlaydi.
    t.kind = 'exam';
    if (dto.instructions !== undefined) t.instructions = String(dto.instructions ?? '').trim().slice(0, 1000) || null;
    // Savollar Part'lardan yoyiladi; eski ilova uchun: yozish shart emas (A), yozuv eng uzun javobgacha
    if (dto.parts !== undefined) t.parts = sanitizeParts(dto.parts);
    t.parts = t.parts ?? [];
    t.questions = examQuestions(t.parts);
    t.hint = null;
    t.sample = null;
    if (dto.writeFirst !== undefined) t.writeFirst = !!dto.writeFirst;
    // A — yozishsiz (eski ilova ham yozishni talab qilmasin); B — teacher bergan so'z chegarasi
    t.minWords = t.writeFirst ? clampInt(dto.minWords ?? t.minWords, 1, 200, 2) || 2 : 0;
    t.maxSec = Math.max(30, ...t.parts.map((x) => x.answerSec));
    assertTaskValid(t);
    const saved = await this.speakingRepo.save(t);
    return { id: saved.id, ...mapSpeakingTask(saved) };
  }

  // ─── Writing topshirig'i ────────────────────────────────────

  async getWritingTask(lessonId: string, blockId: string) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const t = await this.writingRepo.findOne({ where: { id: blockId, lessonId } });
    if (!t) throw new NotFoundException('Writing blok topilmadi');
    return { id: t.id, ...mapWritingTask(t) };
  }

  async saveWritingTask(lessonId: string, blockId: string, dto: SaveWritingTaskDto) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const t = await this.writingRepo.findOne({ where: { id: blockId, lessonId } });
    if (!t) throw new NotFoundException('Writing blok topilmadi');
    if (dto.context !== undefined) t.context = sanitizeText(dto.context, 3000);
    if (dto.sourceText !== undefined) t.sourceText = t.kind === 'part1' ? sanitizeText(dto.sourceText, 5000) : null;
    if (dto.genre !== undefined) t.genre = t.kind === 'part2' ? sanitizeGenre(dto.genre) : null;
    if (dto.items !== undefined) t.items = sanitizeItems(t.kind, dto.items);
    const saved = await this.writingRepo.save(t);
    return { id: saved.id, ...mapWritingTask(saved) };
  }

  // ─── Video ──────────────────────────────────────────────────

  /** Faqat serverga yuklangan fayllar (`/uploads/...`) o'chiriladi — YouTube havolasiga tegilmaydi */
  private removeVideoFiles(v: Pick<LessonVideo, 'source' | 'videoUrl' | 'thumbnailUrl'>) {
    if (v.source === 'upload') removeUploadFile(v.videoUrl);
    removeUploadFile(v.thumbnailUrl);
  }

  async getVideo(lessonId: string, blockId: string) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const v = await this.videoRepo.findOne({ where: { id: blockId, lessonId } });
    if (!v) throw new NotFoundException('Video blok topilmadi');
    return { id: v.id, ...mapLessonVideo(v) };
  }

  /**
   * Video muharriri uchun: Grammatika mashqlari (tushuntirish videosini bog'lash uchun).
   * Ilova ichidagi statik mashqlar (`GRAMMAR_SCREEN_ORDER`, grammatika sahifasi bo'yicha) + teacher qolip mashqlari.
   */
  async getVideoTargets(lessonId: string) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const grammar = await this.grammarRepo.find({ where: { lessonId }, order: { createdAt: 'ASC' } });
    const exercises: { key: string; title: string }[] = [];
    for (const g of grammar) {
      const page = String(g.pageName ?? '').replace(/\.tsx?$/, '');
      const list = GRAMMAR_SCREEN_ORDER[`${page}:grammar`] ?? [];
      list.forEach(([ex, title], i) => exercises.push({ key: `${page}:grammar:${ex}`, title: `Exercise ${i + 1} · ${title}` }));
      const tpl = await this.exerciseRepo.find({
        where: { ownerBlockType: StudentAnswerBlockType.grammar, ownerBlockId: g.id },
        order: { orderIndex: 'ASC' },
      });
      tpl.forEach((e, i) =>
        exercises.push({ key: `tpl:${e.id}`, title: `Qolip ${i + 1} · ${e.title?.trim() || 'Sarlavhasiz mashq'}` }),
      );
    }
    return { exercises };
  }

  async saveVideo(lessonId: string, blockId: string, dto: SaveVideoDto) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const v = await this.videoRepo.findOne({ where: { id: blockId, lessonId } });
    if (!v) throw new NotFoundException('Video blok topilmadi');
    const before = { source: v.source, videoUrl: v.videoUrl, thumbnailUrl: v.thumbnailUrl };

    if (dto.title !== undefined) v.title = String(dto.title ?? '').trim().slice(0, 200);
    if (dto.description !== undefined) v.description = dto.description?.trim() || null;
    if (dto.source !== undefined) {
      if (dto.source !== 'upload' && dto.source !== 'youtube') throw new BadRequestException("Noto'g'ri video manbasi");
      v.source = dto.source;
    }
    if (dto.videoUrl !== undefined) v.videoUrl = dto.videoUrl?.trim() || null;
    if (dto.durationSeconds !== undefined) {
      const d = Math.round(Number(dto.durationSeconds));
      v.durationSeconds = Number.isFinite(d) && d > 0 ? d : null;
    }
    if (dto.thumbnailUrl !== undefined) v.thumbnailUrl = dto.thumbnailUrl?.trim() || null;
    if (dto.chapters !== undefined) v.chapters = sanitizeChapters(dto.chapters);
    if (dto.section !== undefined) {
      if (dto.section !== null && !LESSON_VIDEO_SECTIONS.includes(dto.section)) {
        throw new BadRequestException("Noto'g'ri bo'lim");
      }
      v.section = dto.section;
    }
    if (dto.exerciseKey !== undefined) v.exerciseKey = String(dto.exerciseKey ?? '').trim().slice(0, 120) || null;
    // Mashq tushuntirishi: Grammatikada ilova mashqlari ham, qolip mashqlari (`tpl:<id>`) — har bo'limda
    if (v.section !== 'grammar' && !v.exerciseKey?.startsWith('tpl:')) v.exerciseKey = null;

    if (v.source === 'youtube') {
      v.youtubeId = v.videoUrl ? parseYoutubeId(v.videoUrl) : null;
      if (v.videoUrl && !v.youtubeId) throw new BadRequestException("YouTube havolasi noto'g'ri");
    } else {
      v.youtubeId = null;
      if (v.videoUrl && !v.videoUrl.startsWith('/uploads/videos/')) {
        throw new BadRequestException('Video fayl serverga yuklanishi kerak');
      }
    }

    const saved = await this.videoRepo.save(v);
    // Almashtirilgan eski fayllar diskda qolib ketmasin
    if (before.source === 'upload' && before.videoUrl !== saved.videoUrl) removeUploadFile(before.videoUrl);
    if (before.thumbnailUrl !== saved.thumbnailUrl) removeUploadFile(before.thumbnailUrl);
    return { id: saved.id, ...mapLessonVideo(saved) };
  }

  // ─── Quiz ─────────────────────────────────────────────────────

  async getQuiz(lessonId: string, blockId: string) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const quiz = await this.quizRepo.findOne({ where: { id: blockId, lessonId } });
    if (!quiz) throw new NotFoundException('Quiz blok topilmadi');
    return { id: quiz.id, title: quiz.title, instructions: quiz.instructions ?? null, exercises: await this.getExercises(lessonId, blockId) };
  }

  async saveQuiz(lessonId: string, blockId: string, dto: { title?: string; instructions?: string | null }) {
    await this.lessonsSvc.verifyLesson(lessonId);
    const quiz = await this.quizRepo.findOne({ where: { id: blockId, lessonId } });
    if (!quiz) throw new NotFoundException('Quiz blok topilmadi');
    if (dto.title !== undefined) quiz.title = dto.title;
    if (dto.instructions !== undefined) quiz.instructions = dto.instructions || null;
    const saved = await this.quizRepo.save(quiz);
    return { id: saved.id, title: saved.title, instructions: saved.instructions ?? null };
  }

  // ─── Mashqlar (Exercises) — UMUMIY CRUD (barcha blok turlari uchun) ────

  async getExercises(lessonId: string, blockId: string) {
    const owner = await this.requireOwner(lessonId, blockId);
    const exercises = await this.exerciseRepo.find({
      where: { ownerBlockType: owner.type, ownerBlockId: blockId },
      relations: ['items'],
      // Teng orderIndex bo'lsa (eski ma'lumotda takrorlar bor) — yaratilish tartibi: veb va ilova bir xil ko'rsatadi
      order: { orderIndex: 'ASC', createdAt: 'ASC' },
    });
    return exercises.map((e) => this.mapExercise(e));
  }

  async addExercise(lessonId: string, blockId: string, dto: AddExerciseDto) {
    LESSON_BLOCKS_CACHE.delete(lessonId); // o'quvchi keshi darhol yangilansin
    const owner = await this.requireOwner(lessonId, blockId);
    this.assertType(dto.exerciseType);
    // Oxiriga: count emas, MAX+1 — mashq o'chirilgandan keyin count bilan takroriy orderIndex chiqib,
    // ikki mashq joyi almashib ketardi (R3 ↔ R4)
    const maxOrder = await this.exerciseRepo.maximum('orderIndex', { ownerBlockType: owner.type, ownerBlockId: blockId });
    const count = (maxOrder ?? -1) + 1;
    const ex = await this.exerciseRepo.save(
      this.exerciseRepo.create({
        lessonId,
        ownerBlockType: owner.type,
        ownerBlockId: blockId,
        exerciseType: dto.exerciseType as QuizExerciseType,
        title: dto.title ?? null,
        instructions: dto.instructions ?? null,
        settings: asObject(dto.settings),
        orderIndex: count,
        status: dto.status === 'draft' ? 'draft' : 'published',
      }),
    );
    if (owner.type === StudentAnswerBlockType.reading) this.voiceReadingInBackground(BlocksService.speechOf(ex, []));
    return this.mapExercise({ ...ex, items: [] } as Exercise);
  }

  async updateExercise(lessonId: string, blockId: string, exerciseId: string, dto: UpdateExerciseDto) {
    LESSON_BLOCKS_CACHE.delete(lessonId); // o'quvchi keshi darhol yangilansin
    const owner = await this.requireOwner(lessonId, blockId);
    const ex = await this.exerciseRepo.findOne({ where: { id: exerciseId, ownerBlockId: blockId }, relations: ['items'] });
    if (!ex) throw new NotFoundException('Mashq topilmadi');
    const oldSpeech = BlocksService.speechOf(ex, ex.items);
    if (dto.title !== undefined) ex.title = dto.title;
    if (dto.instructions !== undefined) ex.instructions = dto.instructions;
    if (dto.exerciseType !== undefined) {
      this.assertType(dto.exerciseType);
      ex.exerciseType = dto.exerciseType as QuizExerciseType;
    }
    if (dto.settings !== undefined) ex.settings = asObject(dto.settings);
    await this.exerciseRepo.save(ex);
    const newSpeech = BlocksService.speechOf(ex, ex.items);
    if (owner.type === StudentAnswerBlockType.reading && newSpeech !== oldSpeech) this.voiceReadingInBackground(newSpeech);
    return this.mapExercise(ex);
  }

  /**
   * Qolip muharriri (veb «Test qoliblari») mashqni BITTA so'rovda saqlaydi:
   * sarlavha/topshiriq/sozlamalar + elementlar ro'yxati (yuborilgan tartibda).
   * `id` si bor element yangilanadi (id saqlanadi — o'quvchilar javoblari yo'qolmaydi),
   * `id` siz yangisi yaratiladi, ro'yxatda yo'qlari o'chiriladi.
   */
  async saveExerciseFull(lessonId: string, blockId: string, exerciseId: string, dto: SaveExerciseFullDto) {
    LESSON_BLOCKS_CACHE.delete(lessonId); // o'quvchi keshi darhol yangilansin
    const owner = await this.requireOwner(lessonId, blockId);
    if (!Array.isArray(dto?.items)) throw new BadRequestException('items massiv bo\'lishi kerak');
    if (dto.items.length > 300) throw new BadRequestException('Bitta mashqda 300 tadan ortiq element bo\'lmaydi');

    let passageToVoice: string | null = null;
    const result = await this.exerciseRepo.manager.transaction(async (m) => {
      const exRepo = m.getRepository(Exercise);
      const itRepo = m.getRepository(ExerciseItem);
      const ex = await exRepo.findOne({ where: { id: exerciseId, ownerBlockId: blockId }, relations: ['items'] });
      if (!ex) throw new NotFoundException('Mashq topilmadi');
      const oldSpeech = BlocksService.speechOf(ex, ex.items);

      if (dto.title !== undefined) ex.title = dto.title || null;
      if (dto.instructions !== undefined) ex.instructions = dto.instructions || null;
      if (dto.exerciseType !== undefined) {
        this.assertType(dto.exerciseType);
        ex.exerciseType = dto.exerciseType as QuizExerciseType;
      }
      if (dto.settings !== undefined) ex.settings = asObject(dto.settings);
      const { items: _old, ...plain } = ex;
      await exRepo.save(plain);

      const existing = new Map((ex.items ?? []).map((i) => [i.id, i]));
      const keep = new Set<string>();
      const saved: ExerciseItem[] = [];
      for (const [idx, raw] of dto.items.entries()) {
        const prev = raw.id ? existing.get(raw.id) : undefined;
        const row = prev ?? itRepo.create({ exerciseId: ex.id });
        row.itemText = String(raw.itemText ?? '');
        row.correctAnswer = String(raw.correctAnswer ?? '');
        row.options = Array.isArray(raw.options) ? raw.options : null;
        row.imageUrl = raw.imageUrl ?? null;
        row.explanation = raw.explanation ?? null;
        row.meta = asObject(raw.meta);
        row.orderIndex = idx;
        const s = await itRepo.save(row);
        keep.add(s.id);
        saved.push(s);
      }
      const drop = [...existing.keys()].filter((id) => !keep.has(id));
      if (drop.length) await itRepo.delete(drop);

      const newSpeech = BlocksService.speechOf(ex, saved);
      if (owner.type === StudentAnswerBlockType.reading && newSpeech !== oldSpeech) passageToVoice = newSpeech;
      return this.mapExercise({ ...ex, items: saved } as Exercise);
    });
    // Tranzaksiya yopilgandan keyin (saqlash muvaffaqiyatli bo'lsa)
    if (passageToVoice) this.voiceReadingInBackground(passageToVoice);
    return result;
  }

  async deleteExercise(lessonId: string, blockId: string, exerciseId: string) {
    LESSON_BLOCKS_CACHE.delete(lessonId); // o'quvchi keshi darhol yangilansin
    await this.requireOwner(lessonId, blockId);
    const ex = await this.exerciseRepo.findOne({ where: { id: exerciseId, ownerBlockId: blockId } });
    if (!ex) throw new NotFoundException('Mashq topilmadi');
    const screen = (ex.settings as { screen?: unknown } | null)?.screen;
    await this.exerciseRepo.remove(ex);
    // Faylning oxirgi mashqi o'chsa hujjati ham o'chadi — aks holda ro'yxatga «chala qoralama» bo'lib qaytardi
    const key = typeof screen === 'string' ? screen : `ex-${exerciseId}`;
    const left = await this.exerciseRepo
      .createQueryBuilder('e')
      .where('e.owner_block_id = :blockId', { blockId })
      .andWhere("e.settings->>'screen' = :key", { key })
      .getCount();
    if (!left) await this.docRepo.delete({ blockId, screen: key });
    return { message: "O'chirildi" };
  }

  async reorderExercises(lessonId: string, blockId: string, exerciseIds: string[]) {
    LESSON_BLOCKS_CACHE.delete(lessonId); // o'quvchi keshi darhol yangilansin
    const owner = await this.requireOwner(lessonId, blockId);
    await Promise.all(
      exerciseIds.map((id, idx) =>
        this.exerciseRepo.update({ id, ownerBlockId: blockId, ownerBlockType: owner.type }, { orderIndex: idx }).catch(() => {}),
      ),
    );
    return { message: 'Tartib saqlandi' };
  }

  async addItem(lessonId: string, blockId: string, exerciseId: string, dto: AddItemDto) {
    await this.requireOwner(lessonId, blockId);
    const ex = await this.exerciseRepo.findOne({ where: { id: exerciseId, ownerBlockId: blockId } });
    if (!ex) throw new NotFoundException('Mashq topilmadi');
    const count = await this.itemRepo.count({ where: { exerciseId: ex.id } });
    const item = await this.itemRepo.save(
      this.itemRepo.create({
        exerciseId: ex.id,
        itemText: dto.itemText,
        correctAnswer: dto.correctAnswer,
        options: dto.options ?? null,
        imageUrl: dto.imageUrl ?? null,
        explanation: dto.explanation ?? null,
        meta: asObject(dto.meta),
        orderIndex: count,
      }),
    );
    return this.mapItem(item);
  }

  async updateItem(lessonId: string, blockId: string, exerciseId: string, itemId: string, dto: UpdateItemDto) {
    await this.requireOwner(lessonId, blockId);
    const item = await this.itemRepo.findOne({ where: { id: itemId, exerciseId } });
    if (!item) throw new NotFoundException('Element topilmadi');
    if (dto.itemText !== undefined) item.itemText = dto.itemText;
    if (dto.correctAnswer !== undefined) item.correctAnswer = dto.correctAnswer;
    if (dto.options !== undefined) item.options = dto.options;
    if (dto.imageUrl !== undefined) item.imageUrl = dto.imageUrl;
    if (dto.explanation !== undefined) item.explanation = dto.explanation;
    if (dto.meta !== undefined) item.meta = asObject(dto.meta);
    await this.itemRepo.save(item);
    return this.mapItem(item);
  }

  async deleteItem(lessonId: string, blockId: string, exerciseId: string, itemId: string) {
    await this.requireOwner(lessonId, blockId);
    const item = await this.itemRepo.findOne({ where: { id: itemId, exerciseId } });
    if (!item) throw new NotFoundException('Element topilmadi');
    await this.itemRepo.remove(item);
    return { message: "O'chirildi" };
  }

  async reorderItems(lessonId: string, blockId: string, exerciseId: string, itemIds: string[]) {
    await this.requireOwner(lessonId, blockId);
    await Promise.all(
      itemIds.map((id, idx) => this.itemRepo.update({ id, exerciseId }, { orderIndex: idx }).catch(() => {})),
    );
    return { message: 'Tartib saqlandi' };
  }
}
