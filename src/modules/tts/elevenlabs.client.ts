import { Injectable, Logger } from '@nestjs/common';

const API = process.env.ELEVENLABS_API_BASE || 'https://api.elevenlabs.io';

export interface ElevenAlignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

export interface ElevenSpeech {
  audio: Buffer;
  alignment: ElevenAlignment | null;
}

/** Kalit maqsadi */
export type ElevenKeyPurpose = 'teacher' | 'student';

export interface ElevenVoiceInfo {
  name: string | null;
  previewUrl: string | null;
  gender: string | null;
  accent: string | null;
  description: string | null;
}

/**
 * ElevenLabs — matnni ovozga aylantirish (`/v1/text-to-speech/:voice/with-timestamps`).
 * Narxi oddiy TTS bilan bir xil, qo'shimchasiga har harf vaqti keladi (reading'da so'z belgisi uchun).
 *
 * KALITLAR FAQAT SERVERDA — ilova va vebga hech qachon yuborilmaydi. Uchta kalit (2026-11):
 *   ELEVENLABS_TEACHER_API_KEY — lug'at va kontent talaffuzi (teacher tomoni)
 *   ELEVENLABS_STUDENT_API_KEY — kelajakdagi o'quvchi AI chati (hozir ISHLATILMAYDI)
 *   ELEVENLABS_API_KEY         — dev/test va zaxira: maxsus kalit bo'sh bo'lsa shu olinadi
 * Kalit ElevenLabs'da faqat «Text to Speech» ruxsati, oylik kredit limiti va server IP'si bilan cheklanadi.
 */
@Injectable()
export class ElevenLabsClient {
  private readonly logger = new Logger(ElevenLabsClient.name);

  /** Maqsad bo'yicha kalit; maxsus kalit bo'sh bo'lsa — `ELEVENLABS_API_KEY` */
  keyFor(purpose: ElevenKeyPurpose = 'teacher'): string {
    const own = purpose === 'student' ? process.env.ELEVENLABS_STUDENT_API_KEY : process.env.ELEVENLABS_TEACHER_API_KEY;
    return own?.trim() || process.env.ELEVENLABS_API_KEY?.trim() || '';
  }

  /** Talaffuz (kontent) kaliti */
  get apiKey(): string {
    return this.keyFor('teacher');
  }

  /** Zaxira ovoz — bazada bo'lim ovozi tanlanmagan bo'lsa */
  get voiceId(): string {
    return process.env.ELEVENLABS_VOICE_ID?.trim() || '';
  }

  /** Standart — eng arzon model (Flash: 1 belgi = 0.5 kredit) */
  get modelId(): string {
    return process.env.ELEVENLABS_MODEL_ID?.trim() || 'eleven_flash_v2_5';
  }

  get hasKey(): boolean {
    return !!this.apiKey;
  }

  get configured(): boolean {
    return !!(this.apiKey && this.voiceId);
  }

  /** `voiceId` berilmasa — `ELEVENLABS_VOICE_ID` */
  async speak(text: string, voiceId: string = this.voiceId): Promise<ElevenSpeech> {
    const model = this.modelId;
    const body: Record<string, unknown> = { text, model_id: model };
    // multilingual_v2 language_code ni qabul qilmaydi; flash/turbo da til aniq ko'rsatiladi
    if (!/multilingual_v2/.test(model)) body.language_code = 'en';

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const res = await fetch(
        `${API}/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_64`,
        {
          method: 'POST',
          headers: { 'xi-api-key': this.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        },
      );
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 300);
        throw new Error(`ElevenLabs ${res.status}: ${detail}`);
      }
      const json = (await res.json()) as { audio_base64?: string; alignment?: ElevenAlignment | null };
      if (!json.audio_base64) throw new Error('ElevenLabs: audio_base64 kelmadi');
      return { audio: Buffer.from(json.audio_base64, 'base64'), alignment: json.alignment ?? null };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Ovoz ma'lumoti (`GET /v1/voices/:id`). Kalitda `voices_read` ruxsati bo'lmasa (401) yoki xato bo'lsa — null:
   * chaqiruvchi namuna faylisiz ishlayveradi.
   */
  async voiceInfo(voiceId: string): Promise<ElevenVoiceInfo | null> {
    if (!this.apiKey || !voiceId) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch(`${API}/v1/voices/${encodeURIComponent(voiceId)}`, {
        headers: { 'xi-api-key': this.apiKey, Accept: 'application/json' },
        signal: ctrl.signal,
      });
      if (!res.ok) {
        this.logger.debug(`ElevenLabs voice ${res.status} (voices_read ruxsati bo'lmasligi mumkin)`);
        return null;
      }
      const j = (await res.json()) as {
        name?: string;
        preview_url?: string;
        description?: string;
        labels?: Record<string, string>;
      };
      return {
        name: j.name ?? null,
        previewUrl: j.preview_url ?? null,
        gender: j.labels?.gender ?? null,
        accent: j.labels?.accent ?? null,
        description: j.description ?? null,
      };
    } catch (err) {
      this.logger.debug(`ElevenLabs voice xato: ${(err as Error).message}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
