import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from './base.entity';
import { User } from './user.entity';
import { Lesson } from './lesson.entity';
import { LessonWritingTask } from './lesson-writing-task.entity';

/** Baholash mezonlari (milliy sertifikat): har biri 0–5 */
export const WRITING_CRITERIA = ['task', 'grammar', 'vocabulary', 'coherence', 'mechanics'] as const;
export type WritingCriterion = (typeof WRITING_CRITERIA)[number];
export type WritingScores = Partial<Record<WritingCriterion, number | null>>;

/** Teacher tuzatishi: matndagi bo'lak → to'g'ri shakl */
export interface WritingFix {
  wrong: string;
  right: string;
  /** grammar | vocabulary | mechanics */
  kind: string;
  note: string | null;
}

export enum WritingStatus {
  /** Topshirilgan — teacher navbatida */
  pending = 'pending',
  /** Teacher qayta yozishga qaytargan */
  returned = 'returned',
  graded = 'graded',
}

/**
 * WRITING ishi (2026-11): o'quvchi + topshiriq + item (`1.1`) = bitta ish.
 * Baho → foiz (ballar yig'indisi / 25) → `lesson_progress.writing_score` (shu darsdagi baholangan
 * ishlar o'rtachasi) + coin + bildirishnoma.
 */
@Entity({ name: 'writing_submissions' })
@Index(['userId', 'taskId', 'itemNo'], { unique: true })
@Index(['status', 'submittedAt'])
export class WritingSubmission extends BaseEntity {
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'uuid', name: 'lesson_id' })
  lessonId: string;

  @ManyToOne(() => Lesson, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'lesson_id' })
  lesson: Lesson;

  /** Topshiriq o'chirilsa ham ish qoladi (NULL) — teacher panelda baholanaveradi */
  @Column({ type: 'uuid', name: 'task_id', nullable: true })
  taskId: string | null;

  @ManyToOne(() => LessonWritingTask, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'task_id' })
  task: LessonWritingTask | null;

  /** Universal muharrir «Ochiq javob» (2026-12-19): qolip savoli; taskId NULL bo'ladi */
  @Column({ type: 'uuid', name: 'exercise_item_id', nullable: true })
  exerciseItemId: string | null;

  @Column({ type: 'varchar', length: 10, name: 'item_no' })
  itemNo: string;

  /** Topshiriq nomi va matni — topshirilgan paytdagi nusxa */
  @Column({ type: 'varchar', length: 200, name: 'title', nullable: true })
  title: string | null;

  @Column({ type: 'text', name: 'prompt', nullable: true })
  prompt: string | null;

  @Column({ type: 'int', name: 'min_words', default: 0 })
  minWords: number;

  @Column({ type: 'int', name: 'max_words', default: 0 })
  maxWords: number;

  @Column({ type: 'text', name: 'text' })
  text: string;

  @Column({ type: 'int', name: 'word_count', default: 0 })
  wordCount: number;

  @Column({ type: 'int', name: 'time_spent_sec', default: 0 })
  timeSpentSec: number;

  @Column({ type: 'varchar', length: 20, name: 'status', default: WritingStatus.pending })
  status: WritingStatus;

  @Column({ type: 'jsonb', name: 'scores', default: () => `'{}'::jsonb` })
  scores: WritingScores;

  @Column({ type: 'jsonb', name: 'fixes', default: () => `'[]'::jsonb` })
  fixes: WritingFix[];

  @Column({ type: 'text', name: 'comment', nullable: true })
  comment: string | null;

  /** 0–100: ballar yig'indisi / 25 */
  @Column({ type: 'int', name: 'percent', nullable: true })
  percent: number | null;

  @Column({ type: 'int', name: 'coins', default: 0 })
  coins: number;

  @Column({ type: 'timestamptz', name: 'submitted_at' })
  submittedAt: Date;

  @Column({ type: 'timestamptz', name: 'graded_at', nullable: true })
  gradedAt: Date | null;

  @Column({ type: 'uuid', name: 'graded_by', nullable: true })
  gradedBy: string | null;

  /** O'quvchi baho / qaytarishni ko'rdi */
  @Column({ type: 'timestamptz', name: 'seen_at', nullable: true })
  seenAt: Date | null;
}
