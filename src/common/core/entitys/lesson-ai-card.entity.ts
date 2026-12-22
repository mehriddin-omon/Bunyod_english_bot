import { Column, Entity, JoinColumn, OneToOne } from 'typeorm';
import { BaseEntity } from './base.entity';
import { Lesson } from './lesson.entity';

export type LessonAiCardStatus = 'draft' | 'approved';

/**
 * Dars metodika kartasi (2026-12-22): Professor Dino shu darsni teacher uslubida o'qitishi uchun.
 * Darsga BITTA. `card` — `LessonAiCardContent` (`modules/ai/ai-card.ts`). Dino faqat `approved` kartani ishlatadi.
 * Teacher Word (docx) yuklaydi → Claude qoralama chiqaradi → teacher tahrirlaydi.
 */
@Entity({ name: 'lesson_ai_cards' })
export class LessonAiCard extends BaseEntity {
  @Column({ type: 'uuid', name: 'lesson_id', unique: true })
  lessonId: string;

  @OneToOne(() => Lesson, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'lesson_id' })
  lesson?: Lesson;

  @Column({ type: 'jsonb', name: 'card' })
  card: Record<string, unknown>;

  @Column({ type: 'varchar', length: 16, name: 'status', default: 'draft' })
  status: LessonAiCardStatus;

  /** Kartaga asos bo'lgan fayl nomi (oxirgi yuklangan) */
  @Column({ type: 'varchar', length: 200, name: 'source_name', nullable: true })
  sourceName: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy: string | null;
}
