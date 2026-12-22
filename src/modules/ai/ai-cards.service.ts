import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { LessonAiCard, LessonAiCardStatus } from 'src/common/core/entitys/lesson-ai-card.entity';
import { docxText } from 'src/common/utils/docx-text';
import { CARD_EXTRACT_SYSTEM, CARD_SCHEMA, LessonAiCardContent, isCardEmpty, normalizeCard } from './ai-card';
import { ClaudeClient } from './claude.client';

export const AI_CARD_MAX_BYTES = 8 * 1024 * 1024;

/**
 * Dars metodika kartasi (2026-12-22) — teacher dars muharriri «AI (Dino)» tabi.
 *   GET    /teacher/lessons/:lessonId/ai-card           — karta (yo'q bo'lsa card: null)
 *   POST   /teacher/lessons/:lessonId/ai-card/generate  — multipart `file` (.docx) → Claude qoralamasi (SAQLANMAYDI, teacher tahrirlab saqlaydi)
 *   PUT    /teacher/lessons/:lessonId/ai-card           — { card, status, sourceName? } saqlash
 *   DELETE /teacher/lessons/:lessonId/ai-card
 */
@Injectable()
export class AiCardsService {
  private readonly logger = new Logger(AiCardsService.name);

  constructor(
    @InjectRepository(LessonAiCard) private readonly repo: Repository<LessonAiCard>,
    private readonly ds: DataSource,
    private readonly claude: ClaudeClient,
  ) {}

  private async requireLesson(lessonId: string) {
    const [l] = await this.ds.query(`SELECT id, lesson_name FROM lessons WHERE id = $1`, [lessonId]);
    if (!l) throw new NotFoundException('Dars topilmadi');
    return l as { id: string; lesson_name: string };
  }

  private view(row: LessonAiCard | null) {
    return {
      card: row ? normalizeCard(row.card) : null,
      status: (row?.status ?? null) as LessonAiCardStatus | null,
      sourceName: row?.sourceName ?? null,
      updatedAt: row?.updatedAt ?? null,
      aiConfigured: this.claude.configured,
    };
  }

  async get(lessonId: string) {
    await this.requireLesson(lessonId);
    return this.view(await this.repo.findOne({ where: { lessonId } }));
  }

  /** Dino uchun: faqat tasdiqlangan va bo'sh bo'lmagan karta */
  async approvedCard(lessonId: string): Promise<LessonAiCardContent | null> {
    const row = await this.repo.findOne({ where: { lessonId, status: 'approved' } });
    if (!row) return null;
    const c = normalizeCard(row.card);
    return isCardEmpty(c) ? null : c;
  }

  async save(lessonId: string, body: { card?: unknown; status?: unknown; sourceName?: unknown }, userId: string | null) {
    await this.requireLesson(lessonId);
    const card = normalizeCard(body?.card);
    const status: LessonAiCardStatus = body?.status === 'approved' ? 'approved' : 'draft';
    if (status === 'approved' && isCardEmpty(card)) {
      throw new BadRequestException("Bo'sh kartani tasdiqlab bo'lmaydi: mavzu, formula, qoida yoki doska gapi kerak");
    }
    let row = await this.repo.findOne({ where: { lessonId } });
    if (!row) row = this.repo.create({ lessonId });
    row.card = card as unknown as Record<string, unknown>;
    row.status = status;
    if (typeof body?.sourceName === 'string') row.sourceName = body.sourceName.slice(0, 200) || null;
    row.updatedBy = userId;
    return this.view(await this.repo.save(row));
  }

  async remove(lessonId: string) {
    await this.repo.delete({ lessonId });
    return { ok: true };
  }

  async generate(lessonId: string, file: Express.Multer.File | undefined) {
    const lesson = await this.requireLesson(lessonId);
    if (!this.claude.configured) {
      throw new ServiceUnavailableException({ code: 'AI_NOT_CONFIGURED', message: 'AI sozlanmagan' });
    }
    if (!file?.buffer?.length) throw new BadRequestException('Fayl tanlanmagan');
    const name = (file.originalname || 'fayl').slice(0, 200);
    if (!/\.docx$/i.test(name)) {
      throw new BadRequestException("Faqat Word (.docx) fayli. Eski .doc yoki PDF bo'lsa — Word'da «.docx» qilib saqlang");
    }
    const text = docxText(file.buffer);
    if (!text || text.replace(/\s/g, '').length < 50) {
      throw new UnprocessableEntityException("Fayldan matn o'qib bo'lmadi (bo'sh yoki shikastlangan docx)");
    }

    const res = await this.claude.json<unknown>({
      stableSystem: CARD_EXTRACT_SYSTEM,
      messages: [
        {
          role: 'user',
          content: `Lesson in our system: "${lesson.lesson_name}". File: "${name}".\n\n<handout>\n${text}\n</handout>`,
        },
      ],
      schema: CARD_SCHEMA as unknown as Record<string, unknown>,
      maxTokens: 12_000,
      timeoutMs: 120_000,
      deep: true,
    });
    if (res.refusal || !res.data) {
      this.logger.warn(`Karta chiqarilmadi (lesson=${lessonId}, refusal=${res.refusal})`);
      throw new ServiceUnavailableException("AI kartani tayyorlay olmadi, qayta urinib ko'ring");
    }
    const card = normalizeCard(res.data);
    this.logger.log(
      `Metodika kartasi: lesson=${lessonId} chars=${text.length} in=${res.usage.input} out=${res.usage.output} ${res.ms}ms`,
    );
    return { card, sourceName: name, chars: text.length, ms: res.ms };
  }
}
