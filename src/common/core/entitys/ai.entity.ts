import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from './user.entity';
import { Lesson } from './lesson.entity';

/**
 * PROFESSOR DINO — AI ovozli suhbat (2026-12-21).
 * Migratsiya: `1794300000000-AddAiConversation`. Kod: `src/modules/ai/`.
 * OVOZ FAYLLARI SAQLANMAYDI — faqat matn (transkript) va statistika.
 */

/** Bitta suhbat (o'quvchi «Boshlash» bosgandan «Tugatish»gacha) */
@Entity({ name: 'ai_sessions' })
@Index(['studentId', 'startedAt'])
@Index(['startedAt'])
export class AiSession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'student_id' })
  studentId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'student_id' })
  student?: User;

  /** Kayfiyat preset id (`AI_MOODS`, ai.constants.ts) */
  @Column({ type: 'varchar', length: 30, name: 'mood' })
  mood: string;

  /** 'lesson' | 'free' */
  @Column({ type: 'varchar', length: 10, name: 'topic_type', default: 'free' })
  topicType: string;

  @Column({ type: 'uuid', name: 'lesson_id', nullable: true })
  lessonId: string | null;

  @ManyToOne(() => Lesson, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'lesson_id' })
  lesson?: Lesson;

  /** Rolli o'yin ssenariysi (rolli kayfiyatda): shop | airport | hotel | restaurant | doctor */
  @Column({ type: 'varchar', length: 30, name: 'scenario', nullable: true })
  scenario: string | null;

  /** A1 | A2 | B1 | B2 | C1 */
  @Column({ type: 'varchar', length: 4, name: 'level', default: 'A2' })
  level: string;

  /** male | female */
  @Column({ type: 'varchar', length: 10, name: 'voice_gender', default: 'male' })
  voiceGender: string;

  @Column({ type: 'numeric', precision: 3, scale: 2, name: 'speed', default: 1 })
  speed: string;

  @Column({ type: 'boolean', name: 'translate', default: true })
  translate: boolean;

  @Column({ type: 'boolean', name: 'correct_now', default: true })
  correctNow: boolean;

  /** 2026-12-22 dan: suhbat shifti = boshlanishdagi bugungi qolgan kunlik vaqt (davomiylik sozlamasi olib tashlangan) */
  @Column({ type: 'int', name: 'planned_minutes', default: 10 })
  plannedMinutes: number;

  @Column({ type: 'timestamptz', name: 'started_at', default: () => 'now()' })
  startedAt: Date;

  /** Oxirgi navbat vaqti — tashlab ketilgan suhbat davomiyligi shundan hisoblanadi */
  @Column({ type: 'timestamptz', name: 'last_turn_at', nullable: true })
  lastTurnAt: Date | null;

  @Column({ type: 'timestamptz', name: 'ended_at', nullable: true })
  endedAt: Date | null;

  @Column({ type: 'int', name: 'duration_sec', default: 0 })
  durationSec: number;

  /** O'quvchi navbatlari soni */
  @Column({ type: 'int', name: 'turns_count', default: 0 })
  turnsCount: number;

  /**
   * FAOL vaqt (soniya, 2026-12-22): o'quvchi gapirgani + javob kutish + Dino ovozi. Jim turgan vaqt kirmaydi.
   * Rejalashtirilgan daqiqalar, kunlik chegara, coin va statistika shundan (`duration_sec` = yakundagi faol vaqt).
   */
  @Column({ type: 'int', name: 'active_sec', default: 0 })
  activeSec: number;

  /** Bosqichli dars rejimi holati (`ai-lesson.ts` → LessonState); erkin suhbatda null */
  @Column({ type: 'jsonb', name: 'lesson_state', nullable: true })
  lessonState: Record<string, unknown> | null;

  /** O'quvchi aytgan so'zlar soni (jami) */
  @Column({ type: 'int', name: 'student_words', default: 0 })
  studentWords: number;

  /** 0–100, tugatilganda Claude baholaydi (gaplashilmagan bo'lsa NULL) */
  @Column({ type: 'int', name: 'score', nullable: true })
  score: number | null;

  @Column({ type: 'int', name: 'coins_awarded', default: 0 })
  coinsAwarded: number;

  /** { corrections: [{wrong,right,explainUz}], newWords: [{word,uz}], feedback } */
  @Column({ type: 'jsonb', name: 'summary', nullable: true })
  summary: AiSessionSummary | null;

  // ── Statistika (narx va yuklama — limitni tanlash uchun) ───────────────
  @Column({ type: 'numeric', precision: 10, scale: 2, name: 'stt_seconds', default: 0 })
  sttSeconds: string;

  @Column({ type: 'int', name: 'tts_chars', default: 0 })
  ttsChars: number;

  @Column({ type: 'int', name: 'input_tokens', default: 0 })
  inputTokens: number;

  @Column({ type: 'int', name: 'output_tokens', default: 0 })
  outputTokens: number;

  @Column({ type: 'int', name: 'cache_read_tokens', default: 0 })
  cacheReadTokens: number;

  @Column({ type: 'numeric', precision: 10, scale: 5, name: 'est_cost_usd', default: 0 })
  estCostUsd: string;

  /** student | time_up | abandoned | safety_cap | dino */
  @Column({ type: 'varchar', length: 20, name: 'ended_reason', nullable: true })
  endedReason: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

export interface AiCorrection {
  wrong: string;
  right: string;
  explainUz: string;
}

export interface AiNewWord {
  word: string;
  uz: string;
}

export interface AiSessionSummary {
  corrections: AiCorrection[];
  newWords: AiNewWord[];
  feedback: string;
  /** Dars suhbatida mavzuni o'zlashtirish foizi (`masteryPct`) — 2026-12-22 */
  pct?: number | null;
  /** Shu suhbatdan keyin daraja avtomatik o'zgargan bo'lsa (`AiService.autoLevel`) */
  levelChange?: { from: string; to: string } | null;
}

/** Suhbatdagi bitta navbat: o'quvchi gapi yoki Dino javobi (faqat matn) */
@Entity({ name: 'ai_turns' })
@Index(['sessionId', 'idx'], { unique: true })
export class AiTurn {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'session_id' })
  sessionId: string;

  @ManyToOne(() => AiSession, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'session_id' })
  session?: AiSession;

  @Column({ type: 'int', name: 'idx' })
  idx: number;

  /** student | dino */
  @Column({ type: 'varchar', length: 10, name: 'role' })
  role: string;

  @Column({ type: 'text', name: 'text_en' })
  textEn: string;

  @Column({ type: 'text', name: 'text_uz', nullable: true })
  textUz: string | null;

  @Column({ type: 'jsonb', name: 'corrections', nullable: true })
  corrections: AiCorrection[] | null;

  @Column({ type: 'jsonb', name: 'new_words', nullable: true })
  newWords: AiNewWord[] | null;

  /** Dino navbati qo'shimchasi: { explainUz, item: {word,uz,exampleEn,exampleUz}, stage } */
  @Column({ type: 'jsonb', name: 'meta', nullable: true })
  meta: Record<string, unknown> | null;

  @Column({ type: 'int', name: 'stt_ms', nullable: true })
  sttMs: number | null;

  @Column({ type: 'int', name: 'llm_ms', nullable: true })
  llmMs: number | null;

  @Column({ type: 'int', name: 'tts_ms', nullable: true })
  ttsMs: number | null;

  @Column({ type: 'int', name: 'total_ms', nullable: true })
  totalMs: number | null;

  /** O'quvchi ovozi davomiyligi (s) yoki Dino ovozi davomiyligi */
  @Column({ type: 'numeric', precision: 8, scale: 2, name: 'audio_sec', nullable: true })
  audioSec: string | null;

  @Column({ type: 'int', name: 'tts_chars', default: 0 })
  ttsChars: number;

  @Column({ type: 'int', name: 'input_tokens', default: 0 })
  inputTokens: number;

  @Column({ type: 'int', name: 'output_tokens', default: 0 })
  outputTokens: number;

  @Column({ type: 'boolean', name: 'refusal', default: false })
  refusal: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/** O'quvchining AI sozlamalari (bitta qator) */
@Entity({ name: 'ai_user_settings' })
export class AiUserSettings {
  @PrimaryColumn({ type: 'uuid', name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @Column({ type: 'varchar', length: 30, name: 'mood', default: 'dostona' })
  mood: string;

  @Column({ type: 'varchar', length: 10, name: 'voice_gender', default: 'male' })
  voiceGender: string;

  @Column({ type: 'numeric', precision: 3, scale: 2, name: 'speed', default: 1 })
  speed: string;

  @Column({ type: 'boolean', name: 'translate', default: true })
  translate: boolean;

  @Column({ type: 'boolean', name: 'correct_now', default: true })
  correctNow: boolean;

  /** ESKIRGAN (2026-12-22): ishlatilmaydi, ustun sxema o'zgarmasin deb qoldirilgan */
  @Column({ type: 'int', name: 'minutes', default: 10 })
  minutes: number;

  @Column({ type: 'varchar', length: 4, name: 'level', default: 'A2' })
  level: string;

  /** Birinchi ishlatishdagi rozilik (ovoz AI xizmatiga yuboriladi, saqlanmaydi, teacher transkriptni ko'radi) */
  @Column({ type: 'timestamptz', name: 'consent_at', nullable: true })
  consentAt: Date | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
