import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Exercise } from 'src/common/core/entitys/exercise.entity';
import { ExerciseDocument, ExerciseStatus } from 'src/common/core/entitys/exercise-document.entity';
import { LESSON_BLOCKS_CACHE } from 'src/modules/lessons/lessons.service';
import { BlocksService } from './blocks.service';

const SCREEN_RE = /^[A-Za-z0-9_:.-]{1,80}$/;
const LEGACY_SCREEN_RE = /^ex-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
const MAX_DOC_BYTES = 2_000_000;
const isStatus = (v: unknown): v is ExerciseStatus => v === 'draft' || v === 'published';

/**
 * Universal muharrir hujjatlari (2026-12-19, Bunyod B1/B4):
 * - «Saqlash» — hujjat serverga yoziladi, TASHQI HOLAT (`status`) O'ZGARMAYDI. Yangi hujjat — 'draft'.
 * - Dars ro'yxatidagi «Nashr / Qoralama» — hujjat va undan yig'ilgan mashqlar holati birga almashadi.
 * Mashqlarning o'zi (exercises) eski API (POST …/exercises, PUT …/full) bilan yoziladi; ekran mashqlari
 * `settings.screen` bo'yicha topiladi.
 */
@Injectable()
export class ExerciseDocumentsService {
  constructor(
    @InjectRepository(ExerciseDocument) private readonly docRepo: Repository<ExerciseDocument>,
    @InjectRepository(Exercise) private readonly exerciseRepo: Repository<Exercise>,
    private readonly blocks: BlocksService,
  ) {}

  private map(d: ExerciseDocument, withDoc = false) {
    return {
      id: d.id,
      screen: d.screen,
      title: d.title,
      status: d.status,
      synced: d.synced,
      position: d.position ?? null,
      updatedAt: d.updatedAt,
      ...(withDoc ? { doc: d.doc } : {}),
    };
  }

  private checkScreen(screen: string) {
    if (!SCREEN_RE.test(screen ?? '')) throw new BadRequestException("Ekran kaliti noto'g'ri");
  }

  async list(lessonId: string, blockId: string) {
    await this.blocks.requireOwner(lessonId, blockId);
    const rows = await this.docRepo.find({ where: { blockId }, order: { updatedAt: 'DESC' } });
    return rows.map((d) => this.map(d));
  }

  async get(lessonId: string, blockId: string, screen: string) {
    await this.blocks.requireOwner(lessonId, blockId);
    this.checkScreen(screen);
    const d = await this.docRepo.findOne({ where: { blockId, screen } });
    return d ? this.map(d, true) : null;
  }

  /** «Saqlash»: hujjat yoziladi, holat saqlanadi (yangi bo'lsa — qoralama) */
  async save(lessonId: string, blockId: string, screen: string, body: { doc: unknown; title?: string | null; synced?: boolean; status?: unknown }, userId: string | null) {
    await this.blocks.requireOwner(lessonId, blockId);
    this.checkScreen(screen);
    if (!body?.doc || typeof body.doc !== 'object' || Array.isArray(body.doc)) throw new BadRequestException('doc obyekt bo\'lishi kerak');
    if (JSON.stringify(body.doc).length > MAX_DOC_BYTES) throw new BadRequestException('Hujjat juda katta');
    const title = (body.title ?? '').toString().trim().slice(0, 200) || null;
    let d = await this.docRepo.findOne({ where: { blockId, screen } });
    // Yangi hujjat: holat — qoralama; hujjati yo'q MAVJUD mashqlar ochilgan bo'lsa ularning holati (frontend beradi)
    if (!d) d = this.docRepo.create({ lessonId, blockId, screen, status: isStatus(body.status) ? body.status : 'draft' });
    d.synced = body.synced !== false;
    d.doc = body.doc as Record<string, any>;
    d.title = title;
    d.updatedBy = userId;
    d = await this.docRepo.save(d);
    return this.map(d);
  }

  /** Ekran mashqlari: `settings.screen`; kaliti hali yozilmagan eski mashq — hujjat kaliti `ex-<id>` bo'yicha */
  private screenExercises(blockId: string, screen: string) {
    const legacyId = LEGACY_SCREEN_RE.exec(screen)?.[1] ?? null;
    return this.exerciseRepo
      .createQueryBuilder('e')
      .where('e.owner_block_id = :blockId', { blockId })
      .andWhere(
        legacyId
          ? "(e.settings->>'screen' = :screen OR (e.id = :legacyId AND e.settings->>'screen' IS NULL))"
          : "e.settings->>'screen' = :screen",
        { screen, legacyId },
      )
      .getMany();
  }

  /**
   * Dars ro'yxati tartibi bitta so'rovda: mashqlar, Grammar `layout` va mashqi yo'q qoralamalar o'rni.
   * `documents` da kelmagan hujjatlarning o'rni tozalanadi — ular endi mashqlar tartibida turadi.
   */
  async saveOrder(
    lessonId: string,
    blockId: string,
    body: { exerciseIds?: unknown; layout?: unknown; documents?: unknown },
  ) {
    const owner = await this.blocks.requireOwner(lessonId, blockId);
    const { exerciseIds, layout, documents } = body ?? {};
    const okIds = Array.isArray(exerciseIds) && exerciseIds.length <= 500 && exerciseIds.every((x) => typeof x === 'string');
    const okDocs =
      Array.isArray(documents) &&
      documents.length <= 500 &&
      documents.every((d) => d && SCREEN_RE.test(d.screen ?? '') && Number.isInteger(d.position) && d.position >= 0 && d.position <= 1000);
    if (!okIds || !okDocs) throw new BadRequestException("Tartib noto'g'ri");

    if (owner.type === 'grammar' && Array.isArray(layout)) await this.blocks.updateGrammarLayout(lessonId, blockId, layout);
    if (exerciseIds.length) await this.blocks.reorderExercises(lessonId, blockId, exerciseIds);
    const pos = new Map<string, number>(documents.map((d) => [d.screen, d.position]));
    const docs = await this.docRepo.find({ where: { blockId }, select: ['id', 'screen', 'position'] });
    for (const d of docs) {
      const next = pos.get(d.screen) ?? null;
      // Xom SQL: `updated_at` o'zgarmasin — ro'yxatda «oxirgi saqlangan» vaqti ko'rsatiladi
      if (next !== (d.position ?? null)) {
        await this.docRepo.query('UPDATE "exercise_documents" SET "position" = $1 WHERE "id" = $2', [next, d.id]);
      }
    }
    return { message: 'Tartib saqlandi' };
  }

  /**
   * Tashqi holat: hujjat + ekran mashqlari. `exerciseIds` — hujjati yo'q (eski usulda qo'shilgan) mashqlar uchun.
   * Nashrga o'tkazishda ekranda savolli mashq bo'lmasa — rad etiladi (bo'sh narsa o'quvchiga chiqmasin).
   */
  async setStatus(
    lessonId: string,
    blockId: string,
    body: { status: unknown; screen?: string | null; exerciseIds?: string[] | null },
  ) {
    await this.blocks.requireOwner(lessonId, blockId);
    if (!isStatus(body?.status)) throw new BadRequestException("status: 'draft' yoki 'published'");
    const status = body.status;
    const ids = new Set<string>();
    let doc: ExerciseDocument | null = null;
    if (body.screen) {
      this.checkScreen(body.screen);
      doc = await this.docRepo.findOne({ where: { blockId, screen: body.screen } });
      for (const e of await this.screenExercises(blockId, body.screen)) ids.add(e.id);
      if (!doc && !ids.size) throw new NotFoundException('Ekran topilmadi');
    }
    for (const id of body.exerciseIds ?? []) if (typeof id === 'string') ids.add(id);
    const exercises = ids.size
      ? await this.exerciseRepo.find({ where: { id: In([...ids]), ownerBlockId: blockId }, relations: ['items'] })
      : [];
    if (status === 'published' && !exercises.some((e) => (e.items ?? []).length > 0)) {
      throw new BadRequestException("Nashr qilib bo'lmaydi: savolli mashq yo'q. Avval muharrirda to'ldirib saqlang.");
    }
    if (exercises.length) await this.exerciseRepo.update({ id: In(exercises.map((e) => e.id)) }, { status });
    if (doc) {
      doc.status = status;
      await this.docRepo.save(doc);
    }
    LESSON_BLOCKS_CACHE.delete(lessonId);
    return { status, exerciseIds: exercises.map((e) => e.id), screen: doc?.screen ?? body.screen ?? null };
  }

  /** Faylni o'chirish: hujjat va undan yig'ilgan mashqlar birga */
  async remove(lessonId: string, blockId: string, screen: string) {
    await this.blocks.requireOwner(lessonId, blockId);
    this.checkScreen(screen);
    const ids = (await this.screenExercises(blockId, screen)).map((e) => e.id);
    await this.docRepo.manager.transaction(async (m) => {
      if (ids.length) await m.delete(Exercise, { id: In(ids), ownerBlockId: blockId });
      await m.delete(ExerciseDocument, { blockId, screen });
    });
    LESSON_BLOCKS_CACHE.delete(lessonId);
    return { ok: true, exerciseIds: ids };
  }
}
