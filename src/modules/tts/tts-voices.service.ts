import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TtsSectionVoice, TtsVoice } from '../../common/core/entitys/tts-voice.entity';
import { ElevenLabsClient } from './elevenlabs.client';

/** Ro'yxatdagi ovozlarning eng ko'p soni */
export const TTS_VOICE_LIMIT = 30;

/** Ovoz tanlanadigan bo'limlar. Yangisi (reading, listening, speaking) shu ro'yxatga qo'shiladi. */
export const TTS_SECTIONS = ['vocabulary', 'reading', 'ai_dino_male', 'ai_dino_female'] as const;
export type TtsSection = (typeof TTS_SECTIONS)[number];

export const TTS_SECTION_LABELS: Record<TtsSection, string> = {
  vocabulary: "Lug'at ovozi",
  reading: 'Reading ovozi',
  ai_dino_male: 'Professor Dino — erkak ovozi',
  ai_dino_female: 'Professor Dino — ayol ovozi',
};

export interface VoiceInput {
  voiceId?: string;
  name?: string;
  gender?: string | null;
  accent?: string | null;
  description?: string | null;
}

/** Boshlang'ich ovozlar — migratsiyalar `1792000000000-AddTtsVoices`, `1792100000000-AddReadingVoice` bilan bir xil */
const SEED: (VoiceInput & { voiceId: string; name: string; sections?: TtsSection[] })[] = [
  { voiceId: 'tnSpp4vdxKPjI9w0GnoV', name: 'Hope', gender: 'female', accent: 'American', description: 'Ayol ovozi, amerikacha talaffuz', sections: ['vocabulary', 'reading'] },
  { voiceId: 'dtSEyYGNJqjrtBArPCVZ', name: 'Titan', gender: 'male', accent: 'American', description: 'Erkak ovozi, amerikacha talaffuz' },
];

const CACHE_MS = 60_000;

/**
 * AI OVOZLAR (2026-11) — teacher «AI» sahifasi. Ovozlar ro'yxati (≤ 30) va bo'lim ovozi (har bo'limda bitta).
 * Bo'lim ovozi tanlanmagan (yoki jadval hali yo'q) bo'lsa — `ELEVENLABS_VOICE_ID` zaxira (TtsService.voiceFor).
 */
@Injectable()
export class TtsVoicesService implements OnModuleInit {
  private readonly logger = new Logger(TtsVoicesService.name);
  private readonly cache = new Map<TtsSection, { voiceId: string | null; at: number }>();

  constructor(
    @InjectRepository(TtsVoice) private readonly voices: Repository<TtsVoice>,
    @InjectRepository(TtsSectionVoice) private readonly sections: Repository<TtsSectionVoice>,
    private readonly eleven: ElevenLabsClient,
  ) {}

  /** Dev (synchronize): jadval bo'sh bo'lsa boshlang'ich ovozlar. Production'da buni migratsiya qiladi. */
  async onModuleInit(): Promise<void> {
    try {
      if ((await this.voices.count()) === 0) {
        for (const v of SEED) {
          const row = await this.voices.save(this.voices.create(this.clean(v) as TtsVoice));
          for (const section of v.sections ?? []) {
            await this.sections.save(this.sections.create({ section, voiceRef: row.id }));
          }
        }
        this.logger.log("Boshlang'ich AI ovozlar qo'shildi");
        return;
      }
      // Yangi qo'shilgan bo'lim (masalan reading) — boshlang'ich ovozga biriktiriladi (migratsiya bilan bir xil)
      for (const v of SEED) {
        for (const section of v.sections ?? []) {
          if (await this.sections.findOne({ where: { section } })) continue;
          const row = await this.voices.findOne({ where: { voiceId: v.voiceId } });
          if (row) await this.sections.save(this.sections.create({ section, voiceRef: row.id }));
        }
      }
    } catch (err) {
      this.logger.warn(`AI ovozlar jadvali tayyor emas (migratsiya?): ${(err as Error).message}`);
    }
  }

  static isSection(s: unknown): s is TtsSection {
    return typeof s === 'string' && (TTS_SECTIONS as readonly string[]).includes(s);
  }

  /** Bo'limning ElevenLabs ovoz ID'si yoki null (tanlanmagan / jadval yo'q). Xotirada 1 daqiqa. */
  async voiceIdForSection(section: TtsSection): Promise<string | null> {
    const hit = this.cache.get(section);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.voiceId;
    let voiceId: string | null = null;
    try {
      const row = await this.sections.findOne({ where: { section }, relations: { voice: true } });
      voiceId = row?.voice?.voiceId ?? null;
    } catch (err) {
      this.logger.warn(`Bo'lim ovozi o'qilmadi: ${(err as Error).message}`);
    }
    this.cache.set(section, { voiceId, at: Date.now() });
    return voiceId;
  }

  /**
   * PROFESSOR DINO ovozi (2026-12-21). Kodda ovoz ID'si YO'Q — tartib:
   *   1) teacher «AI» sahifasida tanlangan `ai_dino_male` / `ai_dino_female` bo'lim ovozi;
   *   2) ro'yxatdagi shu jinsdagi birinchi ovoz (`tts_voices.gender`);
   *   3) lug'at ovozi; 4) null (chaqiruvchi `ELEVENLABS_VOICE_ID` ga tushadi).
   */
  async voiceIdForDino(gender: 'male' | 'female'): Promise<string | null> {
    const own = await this.voiceIdForSection(gender === 'female' ? 'ai_dino_female' : 'ai_dino_male');
    if (own) return own;
    try {
      const byGender = await this.voices.findOne({ where: { gender }, order: { createdAt: 'ASC' } });
      if (byGender) return byGender.voiceId;
    } catch (err) {
      this.logger.warn(`Dino ovozi o'qilmadi: ${(err as Error).message}`);
    }
    return this.voiceIdForSection('vocabulary');
  }

  // ─── Ovozlar ─────────────────────────────────────────────────────────────

  async list() {
    const [rows, secs] = await Promise.all([
      this.voices.find({ order: { createdAt: 'ASC' } }),
      this.sections.find(),
    ]);
    const usedBy = new Map<string, TtsSection[]>();
    for (const s of secs) {
      if (!TtsVoicesService.isSection(s.section)) continue;
      usedBy.set(s.voiceRef, [...(usedBy.get(s.voiceRef) ?? []), s.section]);
    }
    return {
      limit: TTS_VOICE_LIMIT,
      voices: rows.map((v) => this.view(v, usedBy.get(v.id) ?? [])),
    };
  }

  async get(id: string): Promise<TtsVoice> {
    const row = await this.voices.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Ovoz topilmadi');
    return row;
  }

  async create(input: VoiceInput) {
    const data = this.clean(input);
    if (!data.voiceId) throw new BadRequestException('Ovoz ID’si kiritilmagan');
    if (!data.name) throw new BadRequestException('Ovoz nomi kiritilmagan');
    if ((await this.voices.count()) >= TTS_VOICE_LIMIT) {
      throw new BadRequestException(`Ko'pi bilan ${TTS_VOICE_LIMIT} ta ovoz qo'shish mumkin — avval keraksizini o'chiring`);
    }
    await this.assertUnique(data.voiceId);

    const info = await this.eleven.voiceInfo(data.voiceId);
    const row = this.voices.create({
      ...data,
      gender: data.gender ?? info?.gender ?? null,
      accent: data.accent ?? info?.accent ?? null,
      previewUrl: info?.previewUrl ?? null,
    } as TtsVoice);
    return this.view(await this.voices.save(row), []);
  }

  async update(id: string, input: VoiceInput) {
    const row = await this.get(id);
    const data = this.clean(input);
    if (data.voiceId !== undefined && data.voiceId !== row.voiceId) {
      if (!data.voiceId) throw new BadRequestException('Ovoz ID’si kiritilmagan');
      await this.assertUnique(data.voiceId, id);
      row.voiceId = data.voiceId;
      row.previewUrl = (await this.eleven.voiceInfo(data.voiceId))?.previewUrl ?? null;
    }
    if (data.name !== undefined) {
      if (!data.name) throw new BadRequestException('Ovoz nomi kiritilmagan');
      row.name = data.name;
    }
    if (data.gender !== undefined) row.gender = data.gender;
    if (data.accent !== undefined) row.accent = data.accent;
    if (data.description !== undefined) row.description = data.description;
    const saved = await this.voices.save(row);
    this.cache.clear();
    return this.view(saved, await this.sectionsOf(id));
  }

  async remove(id: string) {
    const row = await this.get(id);
    const used = await this.sectionsOf(id);
    if (used.length) {
      const names = used.map((s) => `«${TTS_SECTION_LABELS[s]}»`).join(', ');
      throw new BadRequestException(`Bu ovoz ${names} sifatida tanlangan — avval boshqa ovozni tanlang, keyin o'chiring`);
    }
    await this.voices.remove(row);
    return { deleted: true };
  }

  /** Namuna uchun ElevenLabs preview fayli: bo'lmasa bir marta so'rab ko'radi (voices_read kerak), topilsa saqlaydi */
  async previewUrlOf(row: TtsVoice): Promise<string | null> {
    if (row.previewUrl) return row.previewUrl;
    const url = (await this.eleven.voiceInfo(row.voiceId))?.previewUrl ?? null;
    if (url) await this.voices.update(row.id, { previewUrl: url });
    return url;
  }

  // ─── Bo'lim ovozi ────────────────────────────────────────────────────────

  async getSections() {
    const secs = await this.sections.find({ relations: { voice: true } });
    return TTS_SECTIONS.map((section) => {
      const s = secs.find((x) => x.section === section);
      return {
        section,
        label: TTS_SECTION_LABELS[section],
        voice: s?.voice ? this.view(s.voice, [section]) : null,
        fallback: !s?.voice,
      };
    });
  }

  async setSection(section: string, voiceRef: string) {
    if (!TtsVoicesService.isSection(section)) throw new BadRequestException("Noma'lum bo'lim");
    await this.get(voiceRef);
    await this.sections.save(this.sections.create({ section, voiceRef }));
    this.cache.delete(section);
    return this.getSections();
  }

  // ─── Yordamchi ───────────────────────────────────────────────────────────

  private async sectionsOf(voiceRef: string): Promise<TtsSection[]> {
    const rows = await this.sections.find({ where: { voiceRef } });
    return rows.map((r) => r.section).filter(TtsVoicesService.isSection);
  }

  private async assertUnique(voiceId: string, exceptId?: string) {
    const dup = await this.voices.findOne({ where: { voiceId } });
    if (dup && dup.id !== exceptId) throw new ConflictException(`Bu ovoz ro'yxatda bor: «${dup.name}»`);
  }

  private clean(v: VoiceInput): VoiceInput {
    const t = (x: string | null | undefined, max: number) =>
      x === undefined ? undefined : (x ?? '').replace(/\s+/g, ' ').trim().slice(0, max) || null;
    const out: VoiceInput = {};
    if (v.voiceId !== undefined) out.voiceId = (v.voiceId ?? '').trim();
    if (v.name !== undefined) out.name = t(v.name, 80) ?? '';
    if (v.gender !== undefined) out.gender = t(v.gender, 20);
    if (v.accent !== undefined) out.accent = t(v.accent, 60);
    if (v.description !== undefined) out.description = t(v.description, 300);
    return out;
  }

  private view(v: TtsVoice, sections: TtsSection[]) {
    return {
      id: v.id,
      voiceId: v.voiceId,
      name: v.name,
      gender: v.gender,
      accent: v.accent,
      description: v.description,
      previewUrl: v.previewUrl,
      sections,
      createdAt: v.createdAt,
    };
  }
}
