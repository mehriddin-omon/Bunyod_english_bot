import { Column, Entity, ManyToOne, JoinColumn } from 'typeorm';
import { BaseEntity } from './base.entity';
import { Lesson } from './lesson.entity';

@Entity({ name: 'grammar_contents' })
export class GrammarContent extends BaseEntity {
  @Column({ type: 'uuid', name: 'lesson_id' })
  lessonId: string;

  @ManyToOne(() => Lesson, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'lesson_id' })
  lesson: Lesson;

  @Column({ type: 'varchar', name: 'page_name' })
  pageName: string;

  /**
   * (2026-12-05) Bo'lim ichidagi aralash tartib: `v:<videoId>` | `rules` | `ex:<exerciseId>`.
   * null — standart: videolar → qoida kartalari → mashqlar. Ro'yxatda yo'q element shu standart bo'yicha oxiriga.
   */
  @Column({ type: 'jsonb', name: 'layout', nullable: true })
  layout: string[] | null;
}
