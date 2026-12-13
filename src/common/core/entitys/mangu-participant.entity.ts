import { Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm';
import { BaseEntity } from './base.entity';
import { User } from './user.entity';
import { ManguMatch } from './mangu-match.entity';

/**
 * MANGU 3.0 — bellashuv ishtirokchisi (2026-12-12).
 *
 * Ilgari match faqat 2 o'yinchili edi (`player1_*` / `player2_*` ustunlari). Endi guruh
 * bellashuvi: har o'yinchi ALOHIDA qator — 15 kishi bir vaqtda javob berganda bitta
 * qatorni talashmaydi (jsonb ustiga yozib, birovning javobini o'chirib yubormaydi).
 *
 * `status`:
 *   invited  — chaqiriq bordi, hali javob bermagan (30 s)
 *   accepted — qabul qildi (chaqiruvchi o'zi ham shu holatda yaratiladi)
 *   declined — rad etdi
 *   expired  — 30 s ichida javob bermadi / o'yin u kutmasdan boshlandi
 *   left     — o'yin paytida chiqib ketdi (bali saqlanadi, kutilmaydi)
 *
 * O'rin (`place`): ball ↓ → javob berilgan savollar ↓ → umumiy vaqt (`total_ms`) ↑.
 */
export enum ManguParticipantStatus {
  invited = 'invited',
  accepted = 'accepted',
  declined = 'declined',
  expired = 'expired',
  left = 'left',
}

@Entity({ name: 'mangu_participants' })
@Unique('UQ_mangu_participants_match_user', ['matchId', 'userId'])
@Index('IDX_mangu_participants_user_status', ['userId', 'status'])
export class ManguParticipant extends BaseEntity {
  @Column({ type: 'uuid', name: 'match_id' })
  matchId: string;

  @ManyToOne(() => ManguMatch, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'match_id' })
  match: ManguMatch;

  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  /** Chaqiruvchi (match.player1Id bilan bir xil) */
  @Column({ type: 'boolean', name: 'is_host', default: false })
  isHost: boolean;

  @Column({ type: 'varchar', length: 16, enum: ManguParticipantStatus, default: ManguParticipantStatus.invited })
  status: ManguParticipantStatus;

  /** Javoblar: {idx, value, correct, elapsedMs} */
  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  answers: unknown[];

  /** Nechta savolga javob berdi (= joriy savol indeksi) */
  @Column({ type: 'int', default: 0 })
  progress: number;

  @Column({ type: 'int', default: 0 })
  score: number;

  /** Javoblarga ketgan umumiy vaqt, ms (har savol 15 s bilan cheklangan) */
  @Column({ type: 'int', name: 'total_ms', default: 0 })
  totalMs: number;

  /** Yakuniy o'rin (1 = birinchi). O'yin tugaguncha null */
  @Column({ type: 'int', nullable: true })
  place: number | null;

  /** Hamma savolni tugatgan payt */
  @Column({ type: 'timestamptz', name: 'finished_at', nullable: true })
  finishedAt: Date | null;
}
