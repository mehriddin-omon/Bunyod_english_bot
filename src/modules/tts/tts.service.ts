import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { TtsAudio, TtsWordMark } from '../../common/core/entitys/tts-audio.entity';
import { Role } from '../../common/utils/enum';
import { ElevenAlignment, ElevenLabsClient, TTS_LEGACY_MODEL, TTS_PROFILE_TAG } from './elevenlabs.client';
import { TtsSection, TtsVoicesService } from './tts-voices.service';

/** Bitta so'rovdagi matnning eng ko'p uzunligi (reading gapi sig'adi) */
export const TTS_MAX_CHARS = 600;

/** Ovozni yangidan YARATA oladigan rollar. O'quvchi — faqat `ELEVENLABS_STUDENT_GENERATE=true` bo'lsa. */
const GENERATOR_ROLES = new Set<string>([Role.teacher, Role.subTeacher, Role.admin, Role.superAdmin]);

export type TtsStatus = 'ready' | 'not_generated' | 'limit' | 'disabled' | 'invalid' | 'error';

export interface TtsLookup {
  url: string | null;
  words: TtsWordMark[] | null;
  status: TtsStatus;
}

/**
 * TALAFFUZ — YAGONA joy (2026-11, ElevenLabs). Google TTS ham, qurilma TTS'i ham ishlatilmaydi.
 *
 * - Matn normallashtiriladi (boshi/oxiri, ketma-ket bo'shliqlar), kalit = sha256(ovoz | model | profil | matn)
 *   (`hashOf`; eski flash fayllari — profilsiz `ovoz | model | matn`). Model va sozlamalar — `elevenlabs.client.ts` profili.
 * - Lug'at (`section = 'vocabulary'`): yakka so'z / qisqa ibora ElevenLabs'ga «Think.» shaklida yuboriladi (`spokenForm`),
 *   bazadagi matn va so'rov URL'i o'zgarmaydi.
 * - Yangi profildagi fayl hali yo'q bo'lsa o'quvchiga eski (flash) fayl beriladi (`lookup` zaxirasi).
 * - Ovoz: `section` berilsa — teacher «AI» sahifasida tanlagan bo'lim ovozi (`tts_section_voices`),
 *   aks holda (yoki tanlanmagan bo'lsa) — `ELEVENLABS_VOICE_ID`.
 * - Bor bo'lsa — tayyor fayl (kredit sarflanmaydi). Yo'q bo'lsa — faqat ruxsati borlar uchun yaratiladi:
 *   teacher/subTeacher/admin doim; o'quvchi `ELEVENLABS_STUDENT_GENERATE=true` bo'lsa va kunlik
 *   `ELEVENLABS_STUDENT_DAILY_CHARS` (Toshkent kuni) tugamagan bo'lsa.
 * - Bir matn bir vaqtda ikki marta so'ralsa — bitta generatsiya (`inFlight`, backend bitta PM2 jarayonida).
 */
@Injectable()
export class TtsService {
  private readonly logger = new Logger(TtsService.name);
  private readonly inFlight = new Map<string, Promise<TtsAudio | null>>();
  private readonly dir = path.join(process.cwd(), 'uploads', 'tts');

  constructor(
    @InjectRepository(TtsAudio) private readonly repo: Repository<TtsAudio>,
    private readonly eleven: ElevenLabsClient,
    private readonly voices: TtsVoicesService,
  ) {}

  static normalize(text: string | null | undefined): string {
    return (text ?? '').replace(/\s+/g, ' ').trim();
  }

  /** Joriy model (`ELEVENLABS_MODEL_ID`, standart multilingual_v2) */
  get modelId(): string {
    return this.eleven.modelId;
  }

  get enabled(): boolean {
    return this.eleven.hasKey;
  }

  /** Bo'lim ovozi (tanlanmagan bo'lsa — zaxira `ELEVENLABS_VOICE_ID`) */
  async voiceFor(section?: TtsSection | null): Promise<string> {
    if (section) {
      const v = await this.voices.voiceIdForSection(section);
      if (v) return v;
    }
    return this.eleven.voiceId;
  }

  /** Lug'at bo'limi — so'z shakli («Think.») bilan yuboriladi */
  private static isWordSection(section?: TtsSection | null): boolean {
    return section === 'vocabulary';
  }

  /**
   * Kesh kaliti. Eski flash modeli — 2026-12-05 gacha bo'lgan format (shu fayllar zaxira bo'lib o'qiladi),
   * boshqa model — profil versiyasi (`TTS_PROFILE_TAG`) va lug'at belgisi (`:w`) bilan.
   */
  private hashOf(text: string, voiceId: string, opts: { word?: boolean; model?: string } = {}): string {
    const model = opts.model ?? this.eleven.modelId;
    const key =
      model === TTS_LEGACY_MODEL
        ? `${voiceId}|${model}|${text}`
        : `${voiceId}|${model}|${TTS_PROFILE_TAG}${opts.word ? ':w' : ''}|${text}`;
    return createHash('sha256').update(key).digest('hex');
  }

  /**
   * ElevenLabs'ga yuboriladigan shakl: yakka so'z yoki qisqa ibora (≤ 3 so'z), oxirida tinish belgisi bo'lmasa —
   * bosh harf + nuqta («think» → «Think.»). Yalang'och so'zni model bo'lak deb o'qib, xunuk chiqaradi.
   */
  static spokenForm(text: string): string {
    const t = TtsService.normalize(text);
    if (!t || t.split(' ').length > 3 || /[.!?…;:]$/.test(t) || !/[A-Za-z]/.test(t)) return t;
    return `${t.charAt(0).toUpperCase()}${t.slice(1)}.`;
  }

  private studentsMayGenerate(): boolean {
    return process.env.ELEVENLABS_STUDENT_GENERATE === 'true';
  }

  private studentDailyChars(): number {
    const n = Number(process.env.ELEVENLABS_STUDENT_DAILY_CHARS);
    return Number.isFinite(n) && n > 0 ? n : 1500;
  }

  private valid(text: string): boolean {
    return text.length > 0 && text.length <= TTS_MAX_CHARS && /[A-Za-z]/.test(text);
  }

  async find(text: string, section?: TtsSection | null): Promise<TtsAudio | null> {
    const t = TtsService.normalize(text);
    if (!t || !this.enabled) return null;
    const voiceId = await this.voiceFor(section);
    if (!voiceId) return null;
    return this.repo.findOne({ where: { textHash: this.hashOf(t, voiceId, { word: TtsService.isWordSection(section) }) } });
  }

  /** GET /tts — ilova va veb shu yerdan oladi (`section` — bo'lim ovozi, ixtiyoriy) */
  async lookup(
    user: { sub: string; role: string },
    rawText: string,
    section?: TtsSection | null,
    /** true — faqat bor faylni qaytaradi, YARATMAYDI (teacher «o'quvchi qanday eshitadi» tinglovi) */
    peek = false,
  ): Promise<TtsLookup> {
    const text = TtsService.normalize(rawText);
    if (!this.valid(text)) return { url: null, words: null, status: 'invalid' };
    const voiceId = this.enabled ? await this.voiceFor(section) : '';
    if (!voiceId) return { url: null, words: null, status: 'disabled' };

    const word = TtsService.isWordSection(section);
    const existing = await this.repo.findOne({ where: { textHash: this.hashOf(text, voiceId, { word }) } });
    if (existing) return { url: existing.url, words: existing.words, status: 'ready' };

    const isGenerator = GENERATOR_ROLES.has(user.role) && !peek;
    if (!isGenerator) {
      // Bo'lim ovozi yoki model/profil almashtirilgan, lekin bu matn yangisida hali yaratilmagan — o'quvchi ovozsiz
      // qolmasin: eski tayyor fayl beriladi (teacher «Talaffuzni yaratish» / «Audioni yaratish» bilan yangilaydi)
      const old = await this.findFallback(text, voiceId, word);
      if (old) return { url: old.url, words: old.words, status: 'ready' };
      if (peek || !this.studentsMayGenerate()) return { url: null, words: null, status: 'not_generated' };
      const used = await this.usedToday(user.sub);
      if (used + text.length > this.studentDailyChars()) return { url: null, words: null, status: 'limit' };
    }

    const row = await this.ensure(text, user.sub, voiceId, section);
    return row
      ? { url: row.url, words: row.words, status: 'ready' }
      : { url: null, words: null, status: 'error' };
  }

  /**
   * Zaxira fayl (tartib bilan): zaxira ovoz joriy profilda → shu ovoz eski flash'da → zaxira ovoz eski flash'da.
   * Eski flash kaliti faqat joriy model flash bo'lmaganda tekshiriladi.
   */
  private async findFallback(text: string, voiceId: string, word: boolean): Promise<TtsAudio | null> {
    const fallbackVoice = this.eleven.voiceId;
    const hashes: string[] = [];
    if (fallbackVoice && fallbackVoice !== voiceId) hashes.push(this.hashOf(text, fallbackVoice, { word }));
    if (this.eleven.modelId !== TTS_LEGACY_MODEL) {
      hashes.push(this.hashOf(text, voiceId, { model: TTS_LEGACY_MODEL }));
      if (fallbackVoice && fallbackVoice !== voiceId) hashes.push(this.hashOf(text, fallbackVoice, { model: TTS_LEGACY_MODEL }));
    }
    if (!hashes.length) return null;
    const rows = await this.repo.find({ where: { textHash: In(hashes) } });
    for (const h of hashes) {
      const hit = rows.find((r) => r.textHash === h);
      if (hit) return hit;
    }
    return null;
  }

  /**
   * Bor bo'lsa qaytaradi, yo'q bo'lsa yaratadi (ruxsat tekshirilmaydi — chaqiruvchi tekshiradi).
   * `voiceId` berilmasa — zaxira `ELEVENLABS_VOICE_ID`. `section = 'vocabulary'` — so'z shakli («Think.»).
   */
  async ensure(
    rawText: string,
    createdBy: string | null = null,
    voiceId: string = this.eleven.voiceId,
    section?: TtsSection | null,
  ): Promise<TtsAudio | null> {
    const text = TtsService.normalize(rawText);
    if (!this.valid(text) || !this.enabled || !voiceId) return null;
    const word = TtsService.isWordSection(section);
    const hash = this.hashOf(text, voiceId, { word });

    const pending = this.inFlight.get(hash);
    if (pending) return pending;

    const task = (async () => {
      const existing = await this.repo.findOne({ where: { textHash: hash } });
      if (existing) return existing;
      try {
        const spoken = word ? TtsService.spokenForm(text) : text;
        const speech = await this.eleven.speak(spoken, voiceId);
        fs.mkdirSync(this.dir, { recursive: true });
        fs.writeFileSync(path.join(this.dir, `${hash}.mp3`), speech.audio);
        const row = this.repo.create({
          textHash: hash,
          text,
          voiceId,
          modelId: this.eleven.modelId,
          url: `/uploads/tts/${hash}.mp3`,
          chars: text.length,
          words: wordMarks(spoken, speech.alignment),
          createdBy,
        });
        return await this.repo.save(row);
      } catch (err) {
        this.logger.warn(`TTS xato "${text.slice(0, 60)}": ${(err as Error).message}`);
        // Parallel yozilgan bo'lsa — o'shani qaytaramiz
        return this.repo.findOne({ where: { textHash: hash } });
      }
    })();

    this.inFlight.set(hash, task);
    return task.finally(() => this.inFlight.delete(hash));
  }

  /** Fayl manzili yoki null. `section` — bo'lim ovozi (lug'at: `'vocabulary'`). Xato tashlamaydi. */
  async generate(text: string, section?: TtsSection | null): Promise<string | null> {
    try {
      const voiceId = await this.voiceFor(section);
      return (await this.ensure(text, null, voiceId, section))?.url ?? null;
    } catch (err) {
      this.logger.warn(`TTS generate xato: ${(err as Error).message}`);
      return null;
    }
  }

  /** Matnlar ro'yxati — ketma-ket (ElevenLabs'ga bosim tushmasin) */
  async ensureMany(
    texts: string[],
    createdBy: string | null = null,
    section?: TtsSection | null,
  ): Promise<{ total: number; ready: number; failed: number }> {
    const unique = [...new Set(texts.map((t) => TtsService.normalize(t)).filter((t) => this.valid(t)))];
    const voiceId = await this.voiceFor(section);
    let ready = 0;
    let failed = 0;
    for (const t of unique) {
      if (await this.ensure(t, createdBy, voiceId, section)) ready++;
      else failed++;
    }
    return { total: unique.length, ready, failed };
  }

  /**
   * Ko'p matnni bo'lim ovozida PARALLEL yaratish (standart 4 ta — reading «Audioni yaratish», lug'atdagi kabi).
   * Bor fayllar keshdan olinadi (kredit sarflanmaydi). `chars` — yangi yaratilganlar belgilari.
   */
  async voiceMany(
    texts: string[],
    section: TtsSection | null,
    createdBy: string | null = null,
    concurrency = 4,
    /** true — shu ovozda bor fayl ham QAYTA yaratiladi («Qayta ovozlashtirish»: yomon chiqqan ovozni tuzatish) */
    force = false,
  ): Promise<{ total: number; ready: number; failed: number; created: number; chars: number }> {
    const unique = [...new Set(texts.map((t) => TtsService.normalize(t)).filter((t) => this.valid(t)))];
    const voiceId = await this.voiceFor(section);
    const word = TtsService.isWordSection(section);
    let ready = 0;
    let failed = 0;
    let created = 0;
    let chars = 0;
    let next = 0;
    const worker = async () => {
      while (next < unique.length) {
        const t = unique[next++];
        let had = await this.repo.findOne({ where: { textHash: this.hashOf(t, voiceId, { word }) } });
        if (had && force) {
          await this.dropCached(had);
          had = null;
        }
        const row = had ?? (await this.ensure(t, createdBy, voiceId, section));
        if (row) {
          ready++;
          if (!had) {
            created++;
            chars += t.length;
          }
        } else failed++;
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, unique.length) }, worker));
    return { total: unique.length, ready, failed, created, chars };
  }

  /** Kesh yozuvi va faylini o'chirish (qayta yaratishdan oldin). Fayl yo'q bo'lsa ham davom etadi. */
  private async dropCached(row: TtsAudio): Promise<void> {
    try {
      fs.rmSync(path.join(this.dir, `${row.textHash}.mp3`), { force: true });
    } catch {
      /* fayl band yoki yo'q — yozuv baribir o'chiriladi */
    }
    await this.repo.delete({ id: row.id });
  }

  private async usedToday(userId: string): Promise<number> {
    const row = await this.repo
      .createQueryBuilder('t')
      .select('COALESCE(SUM(t.chars), 0)', 'sum')
      .where('t.createdBy = :userId', { userId })
      .andWhere(`t.createdAt >= (date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent')`)
      .getRawOne<{ sum: string }>();
    return Number(row?.sum ?? 0);
  }
}

/** Harf vaqtlaridan so'z vaqtlari (ms). Matn va alignment mos kelmasa — null (ilova butun gapni belgilaydi). */
export function wordMarks(text: string, alignment: ElevenAlignment | null): TtsWordMark[] | null {
  if (!alignment?.characters?.length) return null;
  const { characters, character_start_times_seconds: st, character_end_times_seconds: en } = alignment;
  if (characters.join('') !== text || st.length !== text.length || en.length !== text.length) return null;
  const out: TtsWordMark[] = [];
  const re = /[A-Za-z0-9'’-]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const i = m.index;
    const l = m[0].length;
    out.push({ i, l, s: Math.round(st[i] * 1000), e: Math.round(en[i + l - 1] * 1000) });
  }
  return out;
}
