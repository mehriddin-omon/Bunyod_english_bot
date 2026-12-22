import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from './base.entity';
import { User } from './user.entity';
import { Lesson } from './lesson.entity';
import { Exercise } from './exercise.entity';

/**
 * TEACHER QOLIP MASHQI URINISHLARI (2026-11-28).
 *
 * `student_answers` har savolga faqat SO'NGGI javobni saqlaydi — necha marta ishlangani va
 * har urinish natijasi yo'qolardi. Har «Tekshirish» (yoki runner yakuni) = shu mashq uchun bitta qator.
 * Teacher panel (`student-lesson-detail.service.ts`) urinishlar sonini va natijalarini shundan oladi,
 * ilova (`GET /lessons/:id/my-answers`) esa urinishlar sonini ko'rsatadi.
 *
 *  - correct_count — shu urinishda to'g'ri javob berilgan ballga kiruvchi savollar
 *  - total_count   — mashqdagi BARCHA ballga kiruvchi savollar (javobsizi xato sanaladi)
 *  - percent       — correct / total (0–100)
 */
@Entity({ name: 'template_attempts' })
@Index(['userId', 'lessonId'])
@Index(['userId', 'exerciseId'])
export class TemplateAttempt extends BaseEntity {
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

  /** quiz | reading | listening | grammar */
  @Column({ type: 'varchar', length: 20, name: 'block_type' })
  blockType: string;

  @Column({ type: 'uuid', name: 'block_id' })
  blockId: string;

  @Column({ type: 'uuid', name: 'exercise_id' })
  exerciseId: string;

  @ManyToOne(() => Exercise, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'exercise_id' })
  exercise: Exercise;

  /** Nechinchi urinish (shu o'quvchi + mashq bo'yicha 1, 2, …) */
  @Column({ type: 'int', name: 'attempt_number' })
  attemptNumber: number;

  @Column({ type: 'int', name: 'correct_count' })
  correctCount: number;

  @Column({ type: 'int', name: 'total_count' })
  totalCount: number;

  @Column({ type: 'int', name: 'percent' })
  percent: number;

  @Column({ type: 'timestamptz', name: 'answered_at', default: () => 'now()' })
  answeredAt: Date;

  /** Shu urinishdagi javoblar: [{ id: exercise_items.id, a: javob, ok }] (2026-12-18 dan; eskilarida null) */
  @Column({ type: 'jsonb', name: 'answers', nullable: true })
  answers: AttemptAnswer[] | null;
}

export type AttemptAnswer = { id: string; a: string; ok: boolean };
