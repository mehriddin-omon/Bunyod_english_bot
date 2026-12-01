import { Column, Entity, ManyToOne, JoinColumn, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import { Lesson } from './lesson.entity';

/**
 * `questions` — savol-javob, `monologue` — bitta mavzu,
 * `exam` — milliy sertifikat formati: Part 1.1 / 1.2 / 2 / 3 qoliplari (2026-11-28, `parts`)
 */
export type SpeakingTaskKind = 'questions' | 'monologue' | 'exam';

/** Imtihon formati qismlari (mezon jadvali: Part 1.1 A1–A2, 1.2 B1, 2 B2, 3 C1) */
export type SpeakingPartType = 'p1_1' | 'p1_2' | 'p2' | 'p3';

/**
 * Imtihon formatidagi bitta Part (qolip). Qoidalar va standart vaqtlar — `common/utils/speaking-task.ts`
 * (`SPEAKING_PART_RULES`). O'quvchi ishidagi savollar `questions` ga yoyib yoziladi (`examQuestions`).
 */
export interface SpeakingExamPart {
  type: SpeakingPartType;
  /** p1_1, p1_2 — har biri alohida yoziladi; p2 — hammasi birdaniga ko'rsatiladi, bitta javob; p3 — bo'sh */
  questions: string[];
  /** `/uploads/...` — p1_2: 2 ta, p2: 1 ta; boshqalarida bo'sh */
  images: string[];
  /** p3 — muhokama qilinadigan fikr */
  statement?: string;
  /** p3 — FOR / AGAINST ustunlari */
  forPoints?: string[];
  againstPoints?: string[];
  /** Tayyorgarlik vaqti, soniya (0 — yo'q) */
  prepSec: number;
  /** Javob vaqti, soniya: p1_x — har savolga, p2/p3 — butun javobga */
  answerSec: number;
}
export type SpeakingHintTone = 'affirm' | 'negative' | 'question';

/** Savol: `no` — 1..n, o'quvchi ishidagi baho shu raqamga bog'lanadi */
export interface SpeakingTaskQuestion {
  no: number;
  q: string;
  /** «Boshlash uchun» gap boshlari */
  starters?: string[];
  /** Faqat `exam`: qaysi Part'ga tegishli */
  part?: SpeakingPartType;
}

/** Yozish bosqichi tepasidagi grammatika eslatmasi (ilova `LocalSpeaking.hint` bilan bir xil shakl) */
export interface SpeakingTaskHint {
  label: string;
  chips: { tone: SpeakingHintTone; text: string }[];
}

/**
 * Teacher bergan SPEAKING topshirig'i — har darsga BITTA (`lesson_id` UNIQUE).
 * Ilovadagi tayyor kontentdan (`ilova/src/content/speaking`) USTUN turadi.
 * O'quvchi ishi avvalgidek `speaking_submissions` ga (taskKey = `task:<id>`) tushadi.
 * Boshqa bloklar bilan bitta `order_index` ketma-ketligida tartiblanadi.
 */
@Entity({ name: 'lesson_speaking_tasks' })
export class LessonSpeakingTask extends BaseEntity {
  @Index({ unique: true })
  @Column({ type: 'uuid', name: 'lesson_id' })
  lessonId: string;

  @ManyToOne(() => Lesson, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'lesson_id' })
  lesson: Lesson;

  @Column({ type: 'varchar', name: 'title', default: '' })
  title: string;

  @Column({ type: 'varchar', name: 'kind', default: 'questions' })
  kind: SpeakingTaskKind;

  /** Topshiriq matni (ixtiyoriy) — savollar ustida */
  @Column({ type: 'text', name: 'instructions', nullable: true })
  instructions: string | null;

  @Column({ type: 'jsonb', name: 'questions', default: () => "'[]'" })
  questions: SpeakingTaskQuestion[];

  @Column({ type: 'jsonb', name: 'hint', nullable: true })
  hint: SpeakingTaskHint | null;

  /** Faqat `exam`: Part qoliplari (tartib — 1.1, 1.2, 2, 3). `questions` shundan yoyiladi */
  @Column({ type: 'jsonb', name: 'parts', nullable: true })
  parts: SpeakingExamPart[] | null;

  /**
   * Faqat `exam`: o'quvchi avval javobini yozadimi (B variant) yoki imtihondagidek yozishsiz gapiradimi (A, standart).
   * Teacher har darsda tanlaydi.
   */
  @Column({ type: 'boolean', name: 'write_first', default: false })
  writeFirst: boolean;

  /** Monolog uchun namuna matn */
  @Column({ type: 'jsonb', name: 'sample', nullable: true })
  sample: { title: string; paragraphs: string[] } | null;

  /** Bitta yozuvning eng uzun davomi, soniya */
  @Column({ type: 'int', name: 'max_sec', default: 45 })
  maxSec: number;

  /** Yozma javobdagi eng kam so'z */
  @Column({ type: 'int', name: 'min_words', default: 2 })
  minWords: number;

  @Column({ type: 'int', name: 'order_index', default: 0 })
  orderIndex: number;
}
