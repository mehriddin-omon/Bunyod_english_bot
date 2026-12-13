import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/**
 * Ko'nikmalar haftalik snapshoti (2026-12-12) — migratsiya 1793400000000-AddSkillSnapshots.
 * `skills`: { grammar: 72, reading: null, ... } — o'sha haftadagi oxirgi foizlar.
 */
@Entity({ name: 'skill_snapshots' })
export class SkillSnapshot {
  @PrimaryColumn({ type: 'uuid', name: 'user_id' })
  userId: string;

  @PrimaryColumn({ type: 'date', name: 'week_start' })
  weekStart: string;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  skills: Record<string, number | null>;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
