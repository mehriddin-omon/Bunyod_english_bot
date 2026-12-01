import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { BaseEntity } from './base.entity';

/**
 * AI OVOZLAR (2026-11, ElevenLabs). Teacher panel → «AI» sahifasi.
 *   voice_id    — ElevenLabs ovoz ID'si (UNIQUE)
 *   preview_url — ElevenLabs'ning namuna fayli (voices_read ruxsati bo'lsa olinadi), bo'lmasa NULL
 * Ko'pi bilan `TTS_VOICE_LIMIT` (30) ta — `tts-voices.service.ts` tekshiradi.
 */
@Entity({ name: 'tts_voices' })
export class TtsVoice extends BaseEntity {
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 64, name: 'voice_id' })
  voiceId: string;

  @Column({ type: 'varchar', length: 80, name: 'name' })
  name: string;

  /** female | male | neutral */
  @Column({ type: 'varchar', length: 20, name: 'gender', nullable: true })
  gender: string | null;

  @Column({ type: 'varchar', length: 60, name: 'accent', nullable: true })
  accent: string | null;

  @Column({ type: 'varchar', length: 300, name: 'description', nullable: true })
  description: string | null;

  @Column({ type: 'varchar', length: 500, name: 'preview_url', nullable: true })
  previewUrl: string | null;
}

/**
 * Bo'lim ovozi: har bo'limda BITTA ovoz. Hozir faqat `vocabulary`;
 * keyin `reading` | `listening` | `speaking` shu jadvalga qator bo'lib qo'shiladi.
 * Ovoz o'chirilsa — RESTRICT (tanlangan ovozni o'chirib bo'lmaydi).
 */
@Entity({ name: 'tts_section_voices' })
export class TtsSectionVoice {
  @PrimaryColumn({ type: 'varchar', length: 30, name: 'section' })
  section: string;

  @Column({ type: 'uuid', name: 'voice_ref' })
  voiceRef: string;

  @ManyToOne(() => TtsVoice, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'voice_ref' })
  voice?: TtsVoice;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
