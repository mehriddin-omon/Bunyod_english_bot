import { Column, Entity, Index, Unique } from 'typeorm';
import { BaseEntity } from './base.entity';

export type ExerciseStatus = 'draft' | 'published';

/**
 * Universal muharrir hujjati (2026-12-19): bitta ekran (screen) = bitta fayl. `doc` — muharrir JSON'i (UDoc),
 * chala bo'lsa ham saqlanadi. `status` — tashqi holat; shu ekrandan yig'ilgan `exercises.status` bilan bir xil.
 */
@Entity({ name: 'exercise_documents' })
@Unique('UQ_exercise_documents_block_screen', ['blockId', 'screen'])
@Index(['lessonId'])
export class ExerciseDocument extends BaseEntity {
  @Column({ type: 'uuid', name: 'lesson_id' })
  lessonId: string;

  /** reading/listening/grammar/quiz bloki (polimorf, FK yo'q) */
  @Column({ type: 'uuid', name: 'block_id' })
  blockId: string;

  @Column({ type: 'varchar', length: 80, name: 'screen' })
  screen: string;

  @Column({ type: 'varchar', length: 200, name: 'title', nullable: true })
  title: string | null;

  @Column({ type: 'jsonb', name: 'doc' })
  doc: Record<string, any>;

  @Column({ type: 'varchar', length: 16, name: 'status', default: 'draft' })
  status: ExerciseStatus;

  /** Hujjat mashqlarga to'liq yozilganmi (false — chala/xatoli saqlangan, o'quvchida avvalgi versiya) */
  @Column({ type: 'boolean', name: 'synced', default: true })
  synced: boolean;

  /**
   * Dars ro'yxatidagi o'rni (2026-12-23): hali mashqi yo'q qoralama ham sudraladi. Qiymat — butun ro'yxatdagi indeks;
   * null — mashqlar tartibi bo'yicha (mashqi yo'q bo'lsa — oxirida).
   */
  @Column({ type: 'int', name: 'position', nullable: true })
  position: number | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy: string | null;
}
