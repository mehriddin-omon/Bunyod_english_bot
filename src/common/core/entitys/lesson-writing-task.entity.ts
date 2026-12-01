import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from './base.entity';
import { Lesson } from './lesson.entity';

/** Milliy sertifikat formati: Part 1 — bitta vaziyat + ikki xat (1.1, 1.2), Part 2 — onlayn matn */
export type WritingTaskKind = 'part1' | 'part2';
export type WritingGenre = 'blog' | 'forum' | 'article';

/** Bitta yoziladigan topshiriq (Task 1.1 / 1.2 / Part 2) — o'quvchi ishi `no` ga bog'lanadi */
export interface WritingTaskItem {
  /** "1.1" | "1.2" | "2" */
  no: string;
  /** "Informal letter", "Formal letter", "Forum post" */
  title: string;
  prompt: string;
  minWords: number;
  maxWords: number;
  /** Namuna javob — o'quvchi baholangandan keyin ko'radi */
  sample: string | null;
}

/**
 * Teacher bergan WRITING topshirig'i (2026-11). Darsda bitta Part 1 va bitta Part 2 bo'lishi mumkin
 * (`lesson_id` + `kind` UNIQUE). Boshqa bloklar bilan bitta `order_index` ketma-ketligida.
 * O'quvchi ishi — `writing_submissions` (task + item `no`).
 */
@Entity({ name: 'lesson_writing_tasks' })
@Index(['lessonId', 'kind'], { unique: true })
export class LessonWritingTask extends BaseEntity {
  @Column({ type: 'uuid', name: 'lesson_id' })
  lessonId: string;

  @ManyToOne(() => Lesson, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'lesson_id' })
  lesson: Lesson;

  @Column({ type: 'varchar', length: 10, name: 'kind' })
  kind: WritingTaskKind;

  /** Part 1: vaziyat (rubrika), Part 2: kontekst + savol + topshiriq bitta matnda */
  @Column({ type: 'text', name: 'context', nullable: true })
  context: string | null;

  /** Part 1: kelgan xat matni */
  @Column({ type: 'text', name: 'source_text', nullable: true })
  sourceText: string | null;

  /** Part 2: janr */
  @Column({ type: 'varchar', length: 20, name: 'genre', nullable: true })
  genre: WritingGenre | null;

  @Column({ type: 'jsonb', name: 'items', default: () => `'[]'::jsonb` })
  items: WritingTaskItem[];

  @Column({ type: 'int', name: 'order_index', default: 0 })
  orderIndex: number;
}
