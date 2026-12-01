import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from './base.entity';
import { User } from './user.entity';

/**
 * MENING SO'ZLARIM (2026-11) — o'quvchi o'zi qo'shgan lug'at.
 * Serverda saqlanadi (qurilma almashsa ham yo'qolmaydi). Dars balli va coinga kirmaydi,
 * motivatsiya bo'limi. `en` normalize qilingan (lowercase + trim) ko'rinishda yoziladi —
 * bir xil so'z ikki marta qo'shilmasin. SRS lentaga qo'shiladi: level 0..5, 1/3/7/14/30 kun.
 */
@Entity({ name: 'user_words' })
@Index(['userId', 'en'], { unique: true })
@Index(['userId', 'srsDueAt'])
export class UserWord extends BaseEntity {
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  /** Normalize qilingan: lowercase + trim + oxiridagi tinish belgilari olib tashlanadi */
  @Column({ type: 'varchar', length: 100 })
  en: string;

  @Column({ type: 'varchar', length: 300 })
  uz: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  example: string | null;

  /** 0..5; 3+ mustahkam */
  @Column({ type: 'int', name: 'srs_level', default: 0 })
  srsLevel: number;

  @Column({ type: 'timestamptz', name: 'srs_due_at' })
  srsDueAt: Date;

  @Column({ type: 'timestamptz', name: 'last_reviewed_at', nullable: true })
  lastReviewedAt: Date | null;
}
