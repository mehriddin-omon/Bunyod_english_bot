import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';

export interface ClaudeUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ClaudeJsonResult<T> {
  data: T | null;
  refusal: boolean;
  usage: ClaudeUsage;
  ms: number;
  model: string;
}

const DEFAULT_MODEL = 'claude-haiku-5-5';

/**
 * Claude (Anthropic SDK) — Professor Dino uchun yupqa o'ram (2026-12-21).
 * KALIT FAQAT SERVERDA: `ANTHROPIC_API_KEY`. Kalit bo'lmasa `configured = false` — AI endpointlari 503 qaytaradi.
 * Model: `AI_MODEL` (standart `claude-haiku-5-5`).
 *
 * Kechikish uchun: `effort: low`, Haiku'da fikrlash o'chiq (`thinking: disabled` — Haiku 5.5 da `high` va undan past
 * effort bilan ruxsat). Sonnet 5.5 da `disabled` 400 beradi → `between_tools`; Opus 5.5 / Fable — fikrlash parametri
 * yuborilmaydi (o'chirib bo'lmaydi). Javob formati — structured outputs (`output_config.format`), prefill ishlatilmaydi.
 */
@Injectable()
export class ClaudeClient {
  private readonly logger = new Logger(ClaudeClient.name);
  private client: Anthropic | null = null;

  get apiKey(): string {
    return process.env.ANTHROPIC_API_KEY?.trim() || '';
  }

  get configured(): boolean {
    return !!this.apiKey;
  }

  get model(): string {
    return process.env.AI_MODEL?.trim() || DEFAULT_MODEL;
  }

  /** Dars rejimi modeli (V2, 2026-12-22): `AI_LESSON_MODEL`, bo'sh bo'lsa — `AI_MODEL` / standart Haiku */
  get lessonModel(): string {
    return process.env.AI_LESSON_MODEL?.trim() || this.model;
  }

  private sdk(): Anthropic {
    // baseURL ANIQ beriladi: kompyuterdagi umumiy ANTHROPIC_BASE_URL (masalan dasturchi vositalari qo'ygan) serverga ta'sir qilmasin.
    // `AI_ANTHROPIC_BASE_URL` — faqat lokal sinov (soxta server) uchun.
    if (!this.client) {
      this.client = new Anthropic({
        apiKey: this.apiKey,
        baseURL: process.env.AI_ANTHROPIC_BASE_URL?.trim() || 'https://api.anthropic.com',
        maxRetries: 1,
        timeout: 30_000,
      });
    }
    return this.client;
  }

  /** Modelga mos fikrlash sozlamasi (kechikish uchun iloji boricha o'chiq) */
  private thinkingFor(model: string): Anthropic.ThinkingConfigParam | undefined {
    if (/haiku-5|opus-5(?!-5)|sonnet-5(?!-5)/.test(model)) return { type: 'disabled' };
    if (/sonnet-5-5/.test(model)) return { type: 'between_tools' };
    return undefined;
  }

  /**
   * Bitta so'rov → JSON (sxema bo'yicha). `stableSystem` — keshlanadigan o'zgarmas prompt (birinchi blok),
   * `sessionSystem` — suhbat parametrlari (ikkinchi blok, keshlanmaydi).
   */
  async json<T>(opts: {
    stableSystem: string;
    /** Suhbat davomida o'zgarmaydigan blok (o'quvchi ma'lumotnomasi) — ikkinchi, keshlanadi */
    cachedSystem?: string;
    sessionSystem?: string;
    messages: Anthropic.MessageParam[];
    schema: Record<string, unknown>;
    maxTokens?: number;
    /** Uzun ish (masalan docx → karta) uchun; standart 30 s */
    timeoutMs?: number;
    /** Sifat muhim, tezlik emas (bir martalik ish, masalan docx → karta): fikrlash yoqiq, effort `medium` */
    deep?: boolean;
    /** Boshqa model (dars rejimi — `lessonModel`) */
    model?: string;
  }): Promise<ClaudeJsonResult<T>> {
    const model = opts.model || this.model;
    const system: Anthropic.TextBlockParam[] = [
      { type: 'text', text: opts.stableSystem, cache_control: { type: 'ephemeral' } },
    ];
    if (opts.cachedSystem) system.push({ type: 'text', text: opts.cachedSystem, cache_control: { type: 'ephemeral' } });
    if (opts.sessionSystem) system.push({ type: 'text', text: opts.sessionSystem });

    const thinking = opts.deep ? undefined : this.thinkingFor(model);
    const started = Date.now();
    const res = await this.sdk().messages.create({
      model,
      max_tokens: opts.maxTokens ?? 600,
      system,
      messages: opts.messages,
      ...(thinking ? { thinking } : {}),
      output_config: { effort: opts.deep ? 'medium' : 'low', format: { type: 'json_schema', schema: opts.schema } },
    }, opts.timeoutMs ? { timeout: opts.timeoutMs } : undefined);
    const ms = Date.now() - started;
    const usage: ClaudeUsage = {
      input: res.usage.input_tokens ?? 0,
      output: res.usage.output_tokens ?? 0,
      cacheRead: res.usage.cache_read_input_tokens ?? 0,
      cacheWrite: res.usage.cache_creation_input_tokens ?? 0,
    };

    if (res.stop_reason === 'refusal') {
      this.logger.warn(`Claude refusal (${res.stop_details?.category ?? '—'})`);
      return { data: null, refusal: true, usage, ms, model };
    }
    if (res.stop_reason === 'max_tokens') this.logger.warn('Claude javobi max_tokens da kesildi');

    const text = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    try {
      return { data: JSON.parse(text) as T, refusal: false, usage, ms, model };
    } catch {
      this.logger.warn(`Claude JSON o'qilmadi (stop=${res.stop_reason}): ${text.slice(0, 200)}`);
      return { data: null, refusal: false, usage, ms, model };
    }
  }
}
