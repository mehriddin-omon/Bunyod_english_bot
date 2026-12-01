import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';

/** So'z vaqt belgisi: `i` — matndagi boshlanish indeksi, `l` — uzunligi, `s`/`e` — boshlanish/tugash (ms) */
export interface TtsWordMark {
  i: number;
  l: number;
  s: number;
  e: number;
}

/**
 * TALAFFUZ KESHI (2026-11, ElevenLabs).
 *
 * Bitta matn (+ ovoz + model) — bitta mp3 fayl. ElevenLabs'ga faqat BIRINCHI marta so'raladi,
 * keyin hamma foydalanuvchi shu faylni oladi (kredit qayta sarflanmaydi).
 *   text_hash — sha256(voice | model | normallashtirilgan matn), UNIQUE
 *   url       — `/uploads/tts/<hash>.mp3`
 *   words     — so'zlar vaqti (reading'da aytilayotgan so'zni belgilash uchun), `with-timestamps` dan
 *   chars     — sarflangan belgi soni; `created_by` bilan birga — o'quvchining kunlik limiti shundan sanaladi
 */
@Entity({ name: 'tts_audio' })
@Index(['createdBy', 'createdAt'])
export class TtsAudio extends BaseEntity {
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 64, name: 'text_hash' })
  textHash: string;

  @Column({ type: 'text', name: 'text' })
  text: string;

  @Column({ type: 'varchar', length: 64, name: 'voice_id' })
  voiceId: string;

  @Column({ type: 'varchar', length: 64, name: 'model_id' })
  modelId: string;

  @Column({ type: 'varchar', length: 200, name: 'url' })
  url: string;

  @Column({ type: 'int', name: 'chars', default: 0 })
  chars: number;

  @Column({ type: 'jsonb', name: 'words', nullable: true })
  words: TtsWordMark[] | null;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy: string | null;
}
