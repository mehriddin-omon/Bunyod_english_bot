import { Injectable, Logger } from '@nestjs/common';

const API = process.env.ELEVENLABS_API_BASE || 'https://api.elevenlabs.io';

export interface ElevenAlignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

/**
 * TALAFFUZ PROFILI (2026-12-05) — hamma bo'lim uchun YAGONA sozlama. Ovoz bu yerda YO'Q: u teacher «AI» sahifasidagi
 * bo'lim ovozidan (`tts_section_voices`), bo'lmasa `ELEVENLABS_VOICE_ID` dan olinadi.
 * Sozlama o'zgartirilsa `TTS_PROFILE_TAG` ham o'zgartiriladi — kesh kaliti yangilanib, matnlar qayta yaratiladi.
 */
export const TTS_PROFILE_TAG = 'p1';
export const TTS_DEFAULT_MODEL = 'eleven_multilingual_v2';
/** Eski (2026-12-05 gacha) model: shu model bilan yaratilgan fayllar eski kalit formatida — zaxira sifatida o'qiladi */
export const TTS_LEGACY_MODEL = 'eleven_flash_v2_5';
export const TTS_OUTPUT_FORMAT = 'mp3_44100_128';
export const TTS_VOICE_SETTINGS = {
  stability: 0.7,
  similarity_boost: 0.75,
  style: 0,
  use_speaker_boost: true,
  speed: 0.9,
} as const;

/** Dino ovozi uchun qat'iy seed (standart 4242; `AI_TTS_SEED=0` — tasodifiy) */
function chatSeed(): number {
  const raw = process.env.AI_TTS_SEED;
  if (raw === undefined || raw.trim() === '') return 4242;
  const v = Math.floor(Number(raw));
  return Number.isFinite(v) && v > 0 && v <= 4294967295 ? v : 0;
}

/** eleven_v3 barqarorligi: 0 | 0.5 | 1 (standart 1 — Robust) */
function v3Stability(): number {
  const v = Number(process.env.AI_TTS_V3_STABILITY);
  return v === 0 || v === 0.5 || v === 1 ? v : 1;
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
 *   ELEVENLABS_STUDENT_API_KEY — o'quvchi AI suhbati (Professor Dino: STT + ovoz, `speakChat`, `transcribe`)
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

  /** Standart — `eleven_multilingual_v2` (yakka so'zni ham toza o'qiydi; 1 belgi = 1 kredit). Eski flash — `.env` orqali. */
  get modelId(): string {
    return process.env.ELEVENLABS_MODEL_ID?.trim() || TTS_DEFAULT_MODEL;
  }

  /** Eski flash rejimi: 2026-12-05 gacha bo'lgan so'rov (sozlamasiz, 64 kbps) — orqaga qaytarish uchun */
  get legacyMode(): boolean {
    return this.modelId === TTS_LEGACY_MODEL;
  }

  get hasKey(): boolean {
    return !!this.apiKey;
  }

  get configured(): boolean {
    return !!(this.apiKey && this.voiceId);
  }

  /** `voiceId` berilmasa — `ELEVENLABS_VOICE_ID` */
  async speak(text: string, voiceId: string = this.voiceId): Promise<ElevenSpeech> {
    const body = this.requestBody(text);
    const format = this.legacyMode ? 'mp3_44100_64' : TTS_OUTPUT_FORMAT;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const res = await fetch(
        `${API}/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=${format}`,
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

  /** So'rov tanasi: model + til + profil sozlamalari (eski flash rejimida — sozlamasiz, avvalgidek) */
  requestBody(text: string): Record<string, unknown> {
    const body: Record<string, unknown> = { text, model_id: this.modelId, language_code: 'en' };
    if (!this.legacyMode) body.voice_settings = { ...TTS_VOICE_SETTINGS };
    return body;
  }

  // ─── Professor Dino (AI suhbat, 2026-12-21) — o'quvchi kaliti (`keyFor('student')`) ─────────────

  /**
   * AI suhbat ovozi: `with-timestamps`, tezlik o'quvchi sozlamasidan (0.7–1.2). Fayl SAQLANMAYDI, keshlanmaydi.
   * Model: `AI_TTS_MODEL_ID`, bo'sh bo'lsa — talaffuz modeli (`ELEVENLABS_MODEL_ID`, standart multilingual_v2).
   */
  async speakChat(
    text: string,
    voiceId: string,
    opts: { speed?: number; modelId?: string; mixedUz?: boolean } = {},
  ): Promise<ElevenSpeech & { modelId: string }> {
    const key = this.keyFor('student');
    const modelId = opts.modelId || process.env.AI_TTS_MODEL_ID?.trim() || this.modelId;
    const speed = Math.min(1.2, Math.max(0.7, Number(opts.speed) || 1));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const res = await fetch(
        // 64 kbps — telefonda nutq uchun yetarli, javob hajmi (base64) ikki baravar kichik
        `${API}/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_64`,
        {
          method: 'POST',
          headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            text,
            model_id: modelId,
            // O'zbekcha aralash matn (2026-12-22): ElevenLabs `uz` kodini qabul qilmaydi — til avtomatik aniqlanadi
            ...(opts.mixedUz ? {} : { language_code: 'en' }),
            // eleven_v3 da stability faqat 0 / 0.5 / 1 (Creative / Natural / Robust). 1 — ovoz xabardan xabarga bir xil
            // (2026-12-22: «talaffuzi 2–3 xil bo'lib ketayapti»). `AI_TTS_V3_STABILITY` bilan o'zgartiriladi.
            voice_settings: { ...TTS_VOICE_SETTINGS, speed, ...(modelId.startsWith('eleven_v3') ? { stability: v3Stability() } : {}) },
            // Qat'iy seed — bir xil matn har safar bir xil ohangda (V2.2). `AI_TTS_SEED` (0 — o'chiq)
            ...(chatSeed() ? { seed: chatSeed() } : {}),
          }),
          signal: ctrl.signal,
        },
      );
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 300);
        throw new Error(`ElevenLabs TTS ${res.status}: ${detail}`);
      }
      const json = (await res.json()) as { audio_base64?: string; alignment?: ElevenAlignment | null };
      if (!json.audio_base64) throw new Error('ElevenLabs: audio_base64 kelmadi');
      return { audio: Buffer.from(json.audio_base64, 'base64'), alignment: json.alignment ?? null, modelId };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Nutqni matnga (ElevenLabs Scribe, `POST /v1/speech-to-text`). Model — `ELEVENLABS_STT_MODEL` (standart `scribe_v1`).
   * Til — `AI_STT_LANGUAGE` (bo'sh — avtomatik aniqlash: o'zbekcha gapirsa ham matn chiqadi, Dino inglizchaga qaytaradi).
   */
  async transcribe(
    audio: Buffer,
    filename: string,
    mime: string,
    keyterms: string[] = [],
  ): Promise<{ text: string; languageCode: string | null; audioSec: number | null }> {
    try {
      return await this.transcribeOnce(audio, filename, mime, keyterms);
    } catch (err) {
      // Kalit so'zlar (`keyterms`) model/tarifda qo'llanmasa — ularsiz bir marta qayta
      if (keyterms.length && /STT 4\d\d/.test((err as Error).message)) return this.transcribeOnce(audio, filename, mime, []);
      throw err;
    }
  }

  /**
   * Bitta STT so'rovi. Til MAJBURLANMAYDI (o'zbekcha gap ham matnga aylanadi), `AI_STT_LANGUAGE` berilsa — o'sha.
   * `keyterms` — dars so'zlari / ism (ko'pi bilan 50 ta, har biri ≤ 50 belgi, ≤ 5 so'z; ElevenLabs +20% narx).
   * `AI_STT_KEYTERMS=off` — yubormaslik.
   */
  private async transcribeOnce(
    audio: Buffer,
    filename: string,
    mime: string,
    keyterms: string[],
  ): Promise<{ text: string; languageCode: string | null; audioSec: number | null }> {
    const key = this.keyFor('student');
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(audio)], { type: mime || 'audio/mp4' }), filename || 'audio.m4a');
    form.append('model_id', process.env.ELEVENLABS_STT_MODEL?.trim() || 'scribe_v1');
    form.append('tag_audio_events', 'false');
    const lang = process.env.AI_STT_LANGUAGE?.trim();
    if (lang) form.append('language_code', lang);
    if (process.env.AI_STT_KEYTERMS?.trim().toLowerCase() !== 'off') {
      const terms = [
        ...new Set(
          keyterms
            .map((t) => t.replace(/[<>{}[\]\\]/g, ' ').replace(/\s+/g, ' ').trim())
            .filter((t) => t.length >= 2 && t.length <= 50 && t.split(' ').length <= 5),
        ),
      ].slice(0, 50);
      for (const t of terms) form.append('keyterms', t);
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30_000);
    try {
      const res = await fetch(`${API}/v1/speech-to-text`, {
        method: 'POST',
        headers: { 'xi-api-key': key, Accept: 'application/json' },
        body: form,
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 300);
        throw new Error(`ElevenLabs STT ${res.status}: ${detail}`);
      }
      const j = (await res.json()) as {
        text?: string;
        language_code?: string;
        words?: { start?: number; end?: number; type?: string }[];
      };
      const ends = (j.words ?? []).map((w) => Number(w.end)).filter((n) => Number.isFinite(n));
      return {
        text: (j.text ?? '').replace(/\s+/g, ' ').trim(),
        languageCode: j.language_code ?? null,
        audioSec: ends.length ? Math.max(...ends) : null,
      };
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
