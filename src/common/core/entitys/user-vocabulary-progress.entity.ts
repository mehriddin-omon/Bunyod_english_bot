import { Column, Entity, ManyToOne, JoinColumn, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import { User } from './user.entity';
import { VocabularyRelation } from './vocabulary-relation.entity';

export enum VocabStatus {
  new      = 'new',
  learning = 'learning',
  mastered = 'mastered',
}

@Entity({ name: 'user_vocabulary_progress' })
@Index(['userId', 'pairId'], { unique: true })
@Index('IDX_uvp_pair_id', ['pairId'])
export class UserVocabularyProgress extends BaseEntity {
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'uuid', name: 'pair_id' })
  pairId: string;

  @ManyToOne(() => VocabularyRelation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'pair_id' })
  pair: VocabularyRelation;

  @Column({ type: 'varchar', name: 'status', enum: VocabStatus, default: VocabStatus.new })
  status: VocabStatus;

  @Column({ type: 'int', name: 'attempts', default: 0 })
  attempts: number;

  @Column({ type: 'int', name: 'wrong_attempts', default: 0 })
  wrongAttempts: number;

  @Column({ type: 'timestamptz', name: 'next_review_at', nullable: true })
  nextReviewAt: Date | null;

  /**
   * SRS pog'onasi — 2026-12-20 dan FSRS S dan hisoblanadi (eski ilova uchun, stepFromStability):
   * S < 2 → 0, < 5 → 1, < 14 → 2, < 45 → 3, aks holda 4. next_review_at endi doim to'la (≤ 60 kun).
   */
  @Column({ type: 'int', name: 'srs_step', default: 0 })
  srsStep: number;

  /** Tanishuv (shorts) da birinchi marta ko'rilgan payt */
  @Column({ type: 'timestamptz', name: 'seen_at', nullable: true })
  seenAt: Date | null;

  /** Oxirgi takror (Lenta «Esladim / Eslay olmadim») */
  @Column({ type: 'timestamptz', name: 'last_reviewed_at', nullable: true })
  lastReviewedAt: Date | null;

  /** Oxirgi javob (har qanday mashq/test, 2026-12-06) — ilovada bo'lak sarlavhasida «Oxirgi urinish» */
  @Column({ type: 'timestamptz', name: 'last_attempt_at', nullable: true })
  lastAttemptAt: Date | null;

  /** «O'sish nuqtalari» dan chiqarilgan (3 pog'onadan xatosiz o'tdi). 2026-12-20 dan ishlatilmaydi — «Qiyin» = wordMemory() */
  @Column({ type: 'boolean', name: 'growth_cleared', default: false })
  growthCleared: boolean;

  // ── FSRS-6 xotira holati (2026-12-20) — qoidalar: modules/vocabulary/memory/vocab-memory.ts ──
  // Hammasi null = hali baholanmagan. Kuniga BITTA baho (kunning birinchi javobi).

  /** S — eslash 90% ga tushguncha kun */
  @Column({ type: 'float', name: 'fsrs_stability', nullable: true })
  fsrsStability: number | null;

  /** D — qiyinlik 1–10 */
  @Column({ type: 'float', name: 'fsrs_difficulty', nullable: true })
  fsrsDifficulty: number | null;

  /** Oxirgi baholangan javob vaqti */
  @Column({ type: 'timestamptz', name: 'fsrs_last_at', nullable: true })
  fsrsLastAt: Date | null;

  /** Oxirgi baho: 1 xato (Again), 3 to'g'ri (Good) */
  @Column({ type: 'smallint', name: 'fsrs_last_grade', nullable: true })
  fsrsLastGrade: number | null;
}
