import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from './base.entity';
import { User } from './user.entity';
import { Group } from './group.entity';

/**
 * MANGU — ikki o'quvchi o'rtasidagi bellashuv (2026-11).
 *
 * Birinchi bosqich: faqat LUG'AT (mode = 'vocab'); `types` dan bir yoki
 * bir nechtasi tanlanadi (aralash savol: `test` · `write` · `listen`),
 * so'zlar `lessonIds` dagi ochiq darslardan olinadi va `wordCount` tasi
 * tasodifan ajratiladi.
 *
 * `status`:
 *   waiting_opponent — raqib hali qabul qilmagan (Invite link / Random yoki
 *                      guruhdoshga chaqiriq yuborilgan)
 *   accepted         — ikki tomon tayyor (orbit animatsiyasi)
 *   in_progress      — bellashuv ketyapti
 *   finished         — natija bor
 *   canceled         — bekor qilindi / vaqt tugadi
 */
export enum ManguMode {
  vocab = 'vocab',
  test = 'test',
  grammar = 'grammar',
  listening = 'listening',
}

export enum ManguVocabType {
  test = 'test',
  write = 'write',
  listen = 'listen',
}

export enum ManguStatus {
  waiting_opponent = 'waiting_opponent',
  accepted = 'accepted',
  in_progress = 'in_progress',
  finished = 'finished',
  canceled = 'canceled',
  /** Raqib «Rad etish» bosdi (2026-11-25) */
  declined = 'declined',
  /** Raqib 30 s ichida javob bermadi (2026-11-25) */
  expired = 'expired',
}

/** Guruhdoshga yuborilgan so'rov shuncha soniya amal qiladi */
export const MANGU_INVITE_TTL_SEC = 30;

export enum ManguOpponentKind {
  invite = 'invite', // guruhdoshga chaqiriq
  link = 'link', // taklif link
  random = 'random', // tasodifiy raqib (navbat)
}

@Entity({ name: 'mangu_matches' })
@Index(['player1Id', 'status'])
@Index(['player2Id', 'status'])
@Index(['inviteCode'], { unique: true, where: '"invite_code" IS NOT NULL' })
export class ManguMatch extends BaseEntity {
  @Column({ type: 'varchar', length: 16, enum: ManguMode, default: ManguMode.vocab })
  mode: ManguMode;

  /** Lug'at uchun: ['test','write','listen'] — aralash savollar chiqadi */
  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  types: ManguVocabType[];

  /** Tanlangan dars id'lari (lug'at manbai) */
  @Column({ type: 'jsonb', name: 'lesson_ids', default: () => `'[]'::jsonb` })
  lessonIds: string[];

  /** O'yin so'zlari soni (5..50) */
  @Column({ type: 'int', name: 'word_count' })
  wordCount: number;

  /** Bu match uchun oldindan olingan so'z id'lari (javob tekshirishga). */
  @Column({ type: 'jsonb', name: 'word_ids', default: () => `'[]'::jsonb` })
  wordIds: string[];

  /**
   * Oldindan tuzilgan savollar ro'yxati. Har ikkala o'yinchi BIR XIL tartibni ko'radi,
   * `questions` serverda saqlanadi — javobni server tekshiradi, ilova aldab bo'lmasin.
   * Struktura — `mangu.service.ts` dagi `ManguQuestion` tipi.
   */
  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  questions: unknown[];

  /** Har o'yinchi javoblari: {idx, value, correct, elapsedMs} — oldinga bo'lsa indeks oshadi */
  @Column({ type: 'jsonb', name: 'player1_answers', default: () => `'[]'::jsonb` })
  player1Answers: unknown[];

  @Column({ type: 'jsonb', name: 'player2_answers', default: () => `'[]'::jsonb` })
  player2Answers: unknown[];

  @Column({ type: 'int', name: 'player1_index', default: 0 })
  player1Index: number;

  @Column({ type: 'int', name: 'player2_index', default: 0 })
  player2Index: number;

  @Column({ type: 'uuid', name: 'player1_id' })
  player1Id: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'player1_id' })
  player1: User;

  @Column({ type: 'uuid', name: 'player2_id', nullable: true })
  player2Id: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'player2_id' })
  player2: User | null;

  /** Raqib turi — qanday chaqirilgan (statistika uchun) */
  @Column({ type: 'varchar', length: 16, name: 'opponent_kind', enum: ManguOpponentKind })
  opponentKind: ManguOpponentKind;

  /** Guruh konteksti (invite va random uchun — ayni guruhdagilar oldin) */
  @Column({ type: 'uuid', name: 'group_id', nullable: true })
  groupId: string | null;

  @ManyToOne(() => Group, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'group_id' })
  group: Group | null;

  /** Link rejimi — qisqa kod (6 belgi), do'stga yuboriladi */
  @Column({ type: 'varchar', length: 12, name: 'invite_code', nullable: true })
  inviteCode: string | null;

  @Column({ type: 'varchar', length: 24, enum: ManguStatus, default: ManguStatus.waiting_opponent })
  status: ManguStatus;

  /** Ballar — keyingi bosqich (o'yinning o'zi) da to'ldiriladi */
  @Column({ type: 'int', name: 'player1_score', default: 0 })
  player1Score: number;

  @Column({ type: 'int', name: 'player2_score', default: 0 })
  player2Score: number;

  @Column({ type: 'uuid', name: 'winner_id', nullable: true })
  winnerId: string | null;

  @Column({ type: 'timestamptz', name: 'started_at', nullable: true })
  startedAt: Date | null;

  @Column({ type: 'timestamptz', name: 'finished_at', nullable: true })
  finishedAt: Date | null;

  /** Mangu 3.0: o'yin shu vaqtgacha tugashi kerak (kim tugatmasa, shu holatida hisoblanadi) */
  @Column({ type: 'timestamptz', name: 'deadline_at', nullable: true })
  deadlineAt: Date | null;
}
