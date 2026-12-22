import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository, In } from 'typeorm';
import { VocabularyRelation } from 'src/common/core/entitys/vocabulary-relation.entity';
import { VocabularyExample } from 'src/common/core/entitys/vocabulary-example.entity';
import { VocabularyCategory } from 'src/common/core/entitys/vocabulary-category.entity';
import type { VocabLinkKind } from 'src/common/core/entitys/vocabulary-meaning-link.entity';
import { Lesson } from 'src/common/core/entitys/lesson.entity';
import { VocabularyService, MeaningInput } from './vocabulary.service';
import {
  cleanCollocations,
  commentKey,
  findOrCreateCategories,
  meaningKey,
  MEANING_KEY_SQL,
  normCategoryName,
} from './vocabulary-meta.util';
import type {
  ImportVocabularyDto,
  UpdatePairMetaDto,
  CreateCategoryDto,
  UpdateCategoryDto,
} from './dto';

/**
 * LUG'AT MARKAZI (2026-12-09) — teacher paneldagi barcha darslar lug'ati bir joyda:
 * «So'zlar» (har MA'NO alohida qator), TO'PLAMLAR (Sayohat, Oila…), sinonim/antonim bog'lanishlari
 * va Excel'dan yuklash (Qayerga → Tekshiruv → Natija).
 *
 * Qator = bir xil so'z + bir xil tarjima (`meaningKey`) — bir nechta darsda bo'lishi mumkin.
 * Faqat FAOL to'plamdagi (lessons.vocab_set_no) yoki darssiz so'zlar olinadi. Ro'yxat bitta GROUP BY bilan.
 */

export interface CenterQuery {
  search?: string;
  categoryId?: string; // uuid | 'none'
  lessonId?: string; // uuid | 'free'
  pos?: string;
  filter?: 'all' | 'free' | 'nocategory' | 'nolink' | 'hard';
  page?: number;
  limit?: number;
}

const CODE_SQL = `CASE WHEN l.id IS NULL THEN NULL WHEN u.number IS NULL THEN l.order_index::text
                       ELSE u.number::text || '.' || l.order_index::text END`;

/** Faol juftliklar, ma'no kaliti bo'yicha guruhlangan. $1 — qidiruv ('' — hammasi), $2 — turkum ('' — hammasi) */
const GROUPED_SQL = `
  WITH act AS (
    SELECT r.id, r.created_at, r.attempts, r.wrong_attempts, r.category_id, r.collocations,
           ${MEANING_KEY_SQL()} AS mk, regexp_replace(lower(trim(src.word)), '\\s+', ' ', 'g') AS wk,
           src.word AS en, trg.word AS uz, src.ipa, COALESCE(r.pos, src.pos) AS pos,
           COALESCE(r.image_url, src.image_url) AS image_url, src.lesson_id,
           l.lesson_name, ${CODE_SQL} AS code, u.number AS u_no, l.order_index AS l_no
      FROM vocabulary_relations r
      JOIN vocabularys src ON src.id = r.vocabulary_id AND src.lang = 'en'
      JOIN vocabularys trg ON trg.id = r.translation_id
      LEFT JOIN lessons l ON l.id = src.lesson_id
      LEFT JOIN units u ON u.id = l.unit_id
     WHERE (src.lesson_id IS NULL OR src.set_no = l.vocab_set_no)
       AND ($1 = '' OR lower(src.word) LIKE $1 OR lower(trg.word) LIKE $1)
       AND ($2 = '' OR COALESCE(r.pos, src.pos) = $2)
  ), lk AS (
    SELECT k, COUNT(*)::int AS n FROM (
      SELECT a_key AS k FROM vocabulary_meaning_links UNION ALL SELECT b_key FROM vocabulary_meaning_links
    ) z GROUP BY k
  ), grp AS (
    SELECT mk, min(wk) AS wk, min(en) AS word, min(uz) AS translation, max(ipa) AS ipa, max(pos) AS pos,
           max(image_url) AS image_url,
           array_agg(id ORDER BY u_no NULLS LAST, l_no NULLS LAST, created_at) AS pair_ids,
           (array_agg(category_id ORDER BY created_at) FILTER (WHERE category_id IS NOT NULL))[1] AS category_id,
           (array_agg(collocations ORDER BY jsonb_array_length(collocations) DESC, created_at))[1] AS collocations,
           COALESCE(jsonb_agg(DISTINCT jsonb_build_object('id', lesson_id, 'title', lesson_name, 'code', code))
             FILTER (WHERE lesson_id IS NOT NULL), '[]'::jsonb) AS lessons,
           array_remove(array_agg(DISTINCT lesson_id), NULL) AS lesson_ids,
           min(COALESCE(u_no, 1000000) * 1000 + COALESCE(l_no, 999)) AS first_lesson,
           SUM(attempts)::int AS attempts, SUM(wrong_attempts)::int AS wrong
      FROM act
     GROUP BY mk
  )`;

type CategoryRow = {
  id: string;
  name: string;
  orderIndex: number;
  icon: string | null;
  color: string | null;
  imageUrl: string | null;
};

@Injectable()
export class VocabularyCenterService {
  constructor(
    private readonly ds: DataSource,
    @InjectRepository(VocabularyCategory)
    private readonly categoryRepo: Repository<VocabularyCategory>,
    @InjectRepository(VocabularyRelation)
    private readonly pairRepo: Repository<VocabularyRelation>,
    @InjectRepository(VocabularyExample)
    private readonly exampleRepo: Repository<VocabularyExample>,
    @InjectRepository(Lesson) private readonly lessonRepo: Repository<Lesson>,
    private readonly vocabularyService: VocabularyService,
  ) {}

  // ─── To'plamlar ────────────────────────────────────────────────────────────

  private catOut(c: VocabularyCategory): CategoryRow {
    return {
      id: c.id,
      name: c.name,
      orderIndex: c.orderIndex,
      icon: c.icon,
      color: c.color,
      imageUrl: c.imageUrl,
    };
  }

  /** To'plamlar + har biridagi ma'nolar soni (faol to'plamlar bo'yicha, bitta GROUP BY) */
  async listCategories() {
    const [cats, counts] = await Promise.all([
      this.categoryRepo.find({ order: { orderIndex: 'ASC', name: 'ASC' } }),
      this.ds.query(
        `${GROUPED_SQL} SELECT category_id, COUNT(*)::int AS n FROM grp GROUP BY category_id`,
        ['', ''],
      ),
    ]);
    const map = new Map<string | null, number>(
      counts.map((c: any) => [c.category_id, Number(c.n)]),
    );
    return {
      items: cats.map((c) => ({
        ...this.catOut(c),
        words: map.get(c.id) ?? 0,
      })),
      noCategory: map.get(null) ?? 0,
    };
  }

  private async assertUniqueName(name: string, exceptId?: string) {
    const qb = this.categoryRepo
      .createQueryBuilder('c')
      .where('lower(c.name) = :n', { n: name.toLowerCase() });
    if (exceptId) qb.andWhere('c.id <> :id', { id: exceptId });
    if (await qb.getOne()) throw new BadRequestException("Bunday to'plam bor");
  }

  async createCategory(dto: CreateCategoryDto) {
    const n = normCategoryName(dto.name);
    if (!n) throw new BadRequestException("To'plam nomi bo'sh");
    await this.assertUniqueName(n);
    const max = await this.categoryRepo
      .createQueryBuilder('c')
      .select('COALESCE(MAX(c.order_index), -1)', 'max')
      .getRawOne();
    const saved = await this.categoryRepo.save(
      this.categoryRepo.create({
        name: n,
        orderIndex: Number(max?.max ?? -1) + 1,
        icon: dto.icon?.trim() || null,
        color: dto.color || null,
        imageUrl: dto.imageUrl?.trim() || null,
      }),
    );
    return { ...this.catOut(saved), words: 0 };
  }

  async updateCategory(id: string, dto: UpdateCategoryDto) {
    const c = await this.categoryRepo.findOne({ where: { id } });
    if (!c) throw new NotFoundException("To'plam topilmadi");
    if (dto.name !== undefined) {
      const n = normCategoryName(dto.name);
      if (!n) throw new BadRequestException("To'plam nomi bo'sh");
      await this.assertUniqueName(n, id);
      c.name = n;
    }
    if (dto.icon !== undefined) c.icon = dto.icon.trim() || null;
    if (dto.color !== undefined) c.color = dto.color || null;
    if (dto.imageUrl !== undefined) c.imageUrl = dto.imageUrl.trim() || null;
    return this.catOut(await this.categoryRepo.save(c));
  }

  /** To'plam o'chirilsa so'zlar o'chmaydi — to'plamsiz qoladi (FK ON DELETE SET NULL) */
  async deleteCategory(id: string) {
    const res = await this.categoryRepo.delete(id);
    if (!res.affected) throw new NotFoundException("To'plam topilmadi");
    return { deleted: true };
  }

  async reorderCategories(ids: string[]) {
    await this.ds.transaction(async (m) => {
      for (let i = 0; i < ids.length; i++) {
        await m.query(
          `UPDATE vocabulary_categories SET order_index = $2 WHERE id = $1`,
          [ids[i], i],
        );
      }
    });
    return { ok: true };
  }

  async assignCategory(pairIds: string[], categoryId: string | null) {
    if (
      categoryId &&
      !(await this.categoryRepo.exist({ where: { id: categoryId } }))
    )
      throw new BadRequestException("To'plam topilmadi");
    const res = await this.ds.query(
      `UPDATE vocabulary_relations SET category_id = $2, updated_at = now() WHERE id = ANY($1::uuid[])`,
      [pairIds, categoryId],
    );
    return { updated: Array.isArray(res) ? Number(res[1] ?? 0) : 0 };
  }

  // ─── Ma'noni tahrirlash ────────────────────────────────────────────────────

  /** Shu ma'noning (so'z+tarjima) barcha faol nusxalari — boshqa darslardagisi ham */
  private async sameMeaningIds(
    pairId: string,
    word: string,
    translation: string,
  ): Promise<string[]> {
    const rows: { id: string }[] = await this.ds.query(
      `SELECT r.id FROM vocabulary_relations r
         JOIN vocabularys src ON src.id = r.vocabulary_id AND src.lang = 'en'
         JOIN vocabularys trg ON trg.id = r.translation_id
         LEFT JOIN lessons l ON l.id = src.lesson_id
        WHERE ${MEANING_KEY_SQL()} = $1 AND (src.lesson_id IS NULL OR src.set_no = l.vocab_set_no)`,
      [meaningKey(word, translation)],
    );
    return [...new Set([pairId, ...rows.map((r) => r.id)])];
  }

  /**
   * Turkum, rasm, kollokatsiya, to'plam (va tarjima matni) — ma'noniki. `same` — shu so'z+tarjimaning
   * barcha faol nusxalariga (Lug'at markazi tahriri). Tarjima faqat shu juftlikda o'zgaradi.
   */
  async updatePairMeta(pairId: string, dto: UpdatePairMetaDto, same = false) {
    const pair = await this.pairRepo.findOne({
      where: { id: pairId },
      relations: ['vocabulary', 'translation'],
    });
    if (!pair) throw new NotFoundException('Juft topilmadi');

    const sets: string[] = [];
    const params: unknown[] = [];
    const push = (col: string, cast: string, v: unknown) => {
      params.push(v);
      sets.push(`${col} = $${params.length + 1}::${cast}`);
    };
    if (dto.pos !== undefined) push('pos', 'varchar', dto.pos || null);
    if (dto.imageUrl !== undefined)
      push('image_url', 'varchar', dto.imageUrl.trim() || null);
    if (dto.collocations !== undefined)
      push(
        'collocations',
        'jsonb',
        JSON.stringify(cleanCollocations(dto.collocations)),
      );
    if (dto.categoryName !== undefined) {
      const n = normCategoryName(dto.categoryName);
      push(
        'category_id',
        'uuid',
        n
          ? ((await findOrCreateCategories(this.ds.manager, [n])).get(
              n.toLowerCase(),
            ) ?? null)
          : null,
      );
    } else if (dto.categoryId !== undefined) {
      if (
        dto.categoryId &&
        !(await this.categoryRepo.exist({ where: { id: dto.categoryId } }))
      )
        throw new BadRequestException("To'plam topilmadi");
      push('category_id', 'uuid', dto.categoryId);
    }

    const ids = same
      ? await this.sameMeaningIds(
          pairId,
          pair.vocabulary.word,
          pair.translation.word,
        )
      : [pairId];
    if (sets.length) {
      await this.ds.query(
        `UPDATE vocabulary_relations SET ${sets.join(', ')}, updated_at = now() WHERE id = ANY($1::uuid[])`,
        [ids, ...params],
      );
    }
    if (dto.translation !== undefined) {
      // tarjima o'zgarsa ma'no kaliti o'zgaradi — `same` da barcha nusxalar birga o'zgaradi
      const copies = await this.pairRepo.find({ where: { id: In(ids) }, relations: ['vocabulary', 'translation'] });
      for (const c of copies) await this.renameTranslation(c, dto.translation, c.id === pairId);
    }
    return this.meaningDetail(pairId);
  }

  /**
   * Tarjima matnini o'zgartirish: shu to'plamda bunday o'zbekcha so'z bo'lsa juftlik unga o'tadi,
   * bo'lmasa yangi so'z yaratiladi (boshqa juftliklar ishlatayotgan eski so'z o'zgarmaydi).
   * Bog'lanishlar yangi kalitga ko'chiriladi.
   */
  private async renameTranslation(pair: VocabularyRelation, text: string, moveLinks = true) {
    const t = text.replace(/\s+/g, ' ').trim();
    if (!t || t === pair.translation.word) return;
    const oldKey = meaningKey(pair.vocabulary.word, pair.translation.word);
    const newKey = meaningKey(pair.vocabulary.word, t);
    await this.ds.transaction(async (m) => {
      const src = pair.vocabulary;
      const scope = src.lessonId
        ? `lesson_id = $2 AND set_no = $3`
        : `lesson_id IS NULL AND $2::uuid IS NULL AND set_no = $3`;
      const [found] = await m.query(
        `SELECT id FROM vocabularys WHERE lang = 'uz' AND ${scope} AND regexp_replace(lower(trim(word)), '\\s+', ' ', 'g') = $1 LIMIT 1`,
        [commentKey(t), src.lessonId, src.setNo],
      );
      let trgId: string = found?.id;
      if (!trgId) {
        const [row] = await m.query(
          `INSERT INTO vocabularys (word, lang, lesson_id, set_no, order_index) VALUES ($1, 'uz', $2, $3, $4) RETURNING id`,
          [t, src.lessonId, src.setNo, src.orderIndex],
        );
        trgId = row.id;
      }
      const [dup] = await m.query(
        `SELECT id FROM vocabulary_relations WHERE vocabulary_id = $1 AND translation_id = $2 AND id <> $3`,
        [src.id, trgId, pair.id],
      );
      if (dup) throw new BadRequestException("Bu ma'no darsda bor");
      await m.query(
        `UPDATE vocabulary_relations SET translation_id = $2, updated_at = now() WHERE id = $1`,
        [pair.id, trgId],
      );
      // eski o'zbekcha so'z boshqa juftlikda ishlatilmasa o'chiriladi
      await m.query(
        `DELETE FROM vocabularys v WHERE v.id = $1 AND NOT EXISTS (SELECT 1 FROM vocabulary_relations r WHERE r.translation_id = v.id)`,
        [pair.translationId],
      );
      if (moveLinks && oldKey !== newKey) await this.moveLinks(m, oldKey, newKey);
    });
  }

  private async moveLinks(
    m: { query: (q: string, p?: unknown[]) => Promise<any> },
    oldKey: string,
    newKey: string,
  ) {
    const res = await m.query(
      `DELETE FROM vocabulary_meaning_links WHERE a_key = $1 OR b_key = $1 RETURNING id, a_key, b_key, kind`,
      [oldKey],
    );
    // DELETE ... RETURNING da TypeORM (postgres) `[qatorlar, soni]` qaytaradi — qatorlar birinchi elementda
    const rows: {
      id: string;
      a_key: string;
      b_key: string;
      kind: VocabLinkKind;
    }[] = Array.isArray(res?.[0]) ? res[0] : (res ?? []);
    for (const r of rows) {
      const other = r.a_key === oldKey ? r.b_key : r.a_key;
      if (other === newKey) continue;
      await m.query(
        `INSERT INTO vocabulary_meaning_links (a_key, b_key, kind) VALUES (LEAST($1, $2), GREATEST($1, $2), $3)
         ON CONFLICT (a_key, b_key) DO NOTHING`,
        [newKey, other, r.kind],
      );
    }
  }

  // ─── Sinonim / antonim bog'lanishlari ──────────────────────────────────────

  private async pairKey(pairId: string) {
    const p = await this.pairRepo.findOne({
      where: { id: pairId },
      relations: ['vocabulary', 'translation'],
    });
    if (!p) throw new NotFoundException('Juft topilmadi');
    return { pair: p, key: meaningKey(p.vocabulary.word, p.translation.word) };
  }

  /**
   * Bog'lash uchun ma'no qidiruvi — FAQAT bazadagi ma'nolar (yo'q so'zni bog'lab bo'lmaydi).
   * O'zi va allaqachon bog'langanlari chiqmaydi. Har ma'no bir marta (eng oldingi dars nusxasi).
   */
  async searchMeanings(q: string, excludePairId?: string) {
    const term = commentKey(q ?? '').replace(/[%_\\]/g, (c) => '\\' + c);
    if (!term) return [];
    let exclude: string[] = [];
    if (excludePairId) {
      const { key } = await this.pairKey(excludePairId);
      const linked =
        (await this.vocabularyService.linksFor([key])).get(key) ?? [];
      exclude = [key, ...linked.map((l) => l.key)];
    }
    const rows: any[] = await this.ds.query(
      `SELECT DISTINCT ON (x.mk) x.* FROM (
         SELECT ${MEANING_KEY_SQL()} AS mk, r.id AS pair_id, src.word, trg.word AS translation,
                COALESCE(r.pos, src.pos) AS pos, src.lesson_id, ${CODE_SQL} AS code,
                u.number AS u_no, l.order_index AS l_no,
                (lower(src.word) LIKE $1 || '%') AS starts
           FROM vocabulary_relations r
           JOIN vocabularys src ON src.id = r.vocabulary_id AND src.lang = 'en'
           JOIN vocabularys trg ON trg.id = r.translation_id
           LEFT JOIN lessons l ON l.id = src.lesson_id
           LEFT JOIN units u ON u.id = l.unit_id
          WHERE (src.lesson_id IS NULL OR src.set_no = l.vocab_set_no)
            AND (lower(src.word) LIKE '%' || $1 || '%' OR lower(trg.word) LIKE '%' || $1 || '%')
       ) x
       WHERE NOT (x.mk = ANY($2::text[]))
       ORDER BY x.mk, x.u_no NULLS LAST, x.l_no NULLS LAST`,
      [term, exclude],
    );
    return rows
      .sort(
        (a, b) =>
          Number(b.starts) - Number(a.starts) ||
          String(a.word).localeCompare(String(b.word)),
      )
      .slice(0, 12)
      .map((r) => ({
        pairId: r.pair_id,
        key: r.mk,
        word: r.word,
        translation: r.translation,
        pos: r.pos ?? null,
        lessonId: r.lesson_id ?? null,
        lessonCode: r.code ?? null,
      }));
  }

  async getLinks(pairId: string) {
    const { key } = await this.pairKey(pairId);
    return (await this.vocabularyService.linksFor([key])).get(key) ?? [];
  }

  /** Ikki tomonlama bog'lanish: book=reserve qo'shilsa reserve kartasida ham book chiqadi. Bor bo'lsa turi yangilanadi. */
  async addLink(pairId: string, targetPairId: string, kind: VocabLinkKind) {
    const [{ key: a }, { key: b }] = await Promise.all([
      this.pairKey(pairId),
      this.pairKey(targetPairId),
    ]);
    if (a === b)
      throw new BadRequestException("Ma'noni o'ziga bog'lab bo'lmaydi");
    await this.ds.query(
      `INSERT INTO vocabulary_meaning_links (a_key, b_key, kind) VALUES (LEAST($1, $2), GREATEST($1, $2), $3)
       ON CONFLICT (a_key, b_key) DO UPDATE SET kind = EXCLUDED.kind`,
      [a, b, kind],
    );
    return this.getLinks(pairId);
  }

  async removeLink(linkId: string) {
    const res = await this.ds.query(
      `DELETE FROM vocabulary_meaning_links WHERE id = $1 RETURNING id`,
      [linkId],
    );
    const deleted = Array.isArray(res?.[0]) ? res[0] : res;
    if (!deleted?.length) throw new NotFoundException("Bog'lanish topilmadi");
    return { deleted: true };
  }

  // ─── Lug'at markazi ro'yxati ───────────────────────────────────────────────

  private whereOf(q: CenterQuery, params: unknown[]): string {
    const w: string[] = [];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      w.push(sql.replace('?', `$${params.length}`));
    };
    if (q.categoryId === 'none') w.push('g.category_id IS NULL');
    else if (q.categoryId) add('g.category_id = ?::uuid', q.categoryId);
    if (q.lessonId === 'free') w.push('cardinality(g.lesson_ids) = 0');
    else if (q.lessonId) add('?::uuid = ANY(g.lesson_ids)', q.lessonId);
    if (q.filter === 'free') w.push('cardinality(g.lesson_ids) = 0');
    if (q.filter === 'nocategory') w.push('g.category_id IS NULL');
    if (q.filter === 'nolink') w.push('lk.n IS NULL');
    if (q.filter === 'hard')
      w.push('g.attempts > 0 AND g.wrong * 2 >= g.attempts');
    return w.length ? `WHERE ${w.join(' AND ')}` : '';
  }

  /** So'zlar jadvali: har ma'no alohida qator; bir so'zning ma'nolari ketma-ket (2-si «↳» bilan ko'rsatiladi) */
  async centerWords(q: CenterQuery) {
    const limit = Math.min(Math.max(Number(q.limit) || 20, 1), 100);
    const page = Math.max(Number(q.page) || 1, 1);
    const search = commentKey(q.search ?? '').replace(
      /[%_\\]/g,
      (c) => '\\' + c,
    );
    const params: unknown[] = [search ? `%${search}%` : '', q.pos ?? ''];
    const where = this.whereOf(q, params);
    params.push(limit, (page - 1) * limit);
    const rows: any[] = await this.ds.query(
      `${GROUPED_SQL}
       SELECT g.*, c.name AS category_name, c.icon AS category_icon, c.color AS category_color,
              c.image_url AS category_image, COALESCE(lk.n, 0) AS links,
              (SELECT COUNT(*) FROM vocabulary_examples e WHERE e.pair_id = ANY(g.pair_ids))::int AS examples,
              COUNT(*) OVER()::int AS total
         FROM grp g
         LEFT JOIN lk ON lk.k = g.mk
         LEFT JOIN vocabulary_categories c ON c.id = g.category_id
         ${where}
        ORDER BY g.wk, g.first_lesson, g.mk
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return {
      total: rows[0]?.total ?? 0,
      page,
      limit,
      items: rows.map((r) => this.rowOut(r)),
    };
  }

  private rowOut(r: any) {
    const att = Number(r.attempts ?? 0);
    return {
      key: r.mk as string,
      pairIds: r.pair_ids as string[],
      word: r.word,
      translation: r.translation,
      ipa: r.ipa,
      pos: r.pos,
      imageUrl: r.image_url,
      lessons: (r.lessons ?? []).sort((a: any, b: any) =>
        String(a.code).localeCompare(String(b.code), undefined, {
          numeric: true,
        }),
      ),
      category: r.category_id
        ? {
            id: r.category_id,
            name: r.category_name,
            icon: r.category_icon,
            color: r.category_color,
            imageUrl: r.category_image,
          }
        : null,
      links: Number(r.links ?? 0),
      collocations: r.collocations ?? [],
      attempts: att,
      correctPct:
        att > 0 ? Math.round(((att - Number(r.wrong)) / att) * 100) : null,
      hasExample: Number(r.examples) > 0,
    };
  }

  /**
   * O'ng panel: so'zning BARCHA ma'nolari (Ma'nolari yorliqlari) — har biri o'z turkumi, rasmi,
   * to'plami, misoli, bog'lanishlari, kollokatsiyasi va statistikasi bilan. Tahrir — birinchi juftlik orqali (?same=1).
   */
  async wordMeanings(word: string) {
    const wk = commentKey(word ?? '');
    if (!wk) throw new BadRequestException("So'z kerak");
    const rows: any[] = await this.ds.query(
      `${GROUPED_SQL}
       SELECT g.*, c.name AS category_name, c.icon AS category_icon, c.color AS category_color,
              c.image_url AS category_image, COALESCE(lk.n, 0) AS links, 0 AS examples
         FROM grp g
         LEFT JOIN lk ON lk.k = g.mk
         LEFT JOIN vocabulary_categories c ON c.id = g.category_id
        WHERE g.wk = $3
        ORDER BY g.first_lesson, g.mk`,
      ['', '', wk],
    );
    if (!rows.length) throw new NotFoundException("So'z topilmadi");
    const firstIds = rows.map((r) => r.pair_ids[0] as string);
    const [examples, links] = await Promise.all([
      this.exampleRepo.find({
        where: { pairId: In(firstIds) },
        order: { orderIndex: 'ASC' },
      }),
      this.vocabularyService.linksFor(rows.map((r) => r.mk)),
    ]);
    return {
      word: rows[0].word,
      ipa: rows.find((r) => r.ipa)?.ipa ?? null,
      meanings: rows.map((r) => {
        const ex = examples.find((e) => e.pairId === r.pair_ids[0]);
        return {
          ...this.rowOut(r),
          pairId: r.pair_ids[0] as string,
          example: ex
            ? { englishText: ex.englishText, uzbekText: ex.uzbekText ?? null }
            : null,
          linkList: links.get(r.mk) ?? [],
        };
      }),
    };
  }

  private async meaningDetail(pairId: string) {
    const p = await this.pairRepo.findOne({
      where: { id: pairId },
      relations: ['vocabulary', 'translation', 'category'],
    });
    if (!p) throw new NotFoundException('Juft topilmadi');
    return {
      pairId,
      translation: p.translation.word,
      pos: p.pos ?? p.vocabulary.pos,
      imageUrl: p.imageUrl ?? p.vocabulary.imageUrl,
      collocations: p.collocations ?? [],
      category: p.category ? this.catOut(p.category) : null,
    };
  }

  /** Yuqoridagi kataklar: jami, darssiz, to'plamsiz, bog'lanishsiz, qiyin */
  async centerSummary() {
    const [r] = await this.ds.query(
      `${GROUPED_SQL}
       SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE cardinality(g.lesson_ids) = 0)::int AS free,
              COUNT(*) FILTER (WHERE g.category_id IS NULL)::int AS nocategory,
              COUNT(*) FILTER (WHERE lk.n IS NULL)::int AS nolink,
              COUNT(*) FILTER (WHERE g.attempts > 0 AND g.wrong * 2 >= g.attempts)::int AS hard,
              (SELECT COUNT(DISTINCT x) FROM grp, unnest(grp.lesson_ids) x)::int AS lessons
         FROM grp g LEFT JOIN lk ON lk.k = g.mk`,
      ['', ''],
    );
    return {
      total: r?.total ?? 0,
      free: r?.free ?? 0,
      noCategory: r?.nocategory ?? 0,
      noLinks: r?.nolink ?? 0,
      hard: r?.hard ?? 0,
      lessons: r?.lessons ?? 0,
    };
  }

  /**
   * Tanlangan ma'nolarni darsning FAOL lug'atiga qo'shadi (so'z, turkum, rasm, misol, kollokatsiya,
   * to'plam bilan). So'z darsda bo'lsa unga juftlik qo'shiladi; shu ma'no bor bo'lsa — o'tkazib yuboriladi.
   * Bog'lanishlar ma'no kaliti bo'yicha bo'lgani uchun yangi nusxada ham ishlaydi.
   */
  async addPairsToLesson(pairIds: string[], lessonId: string) {
    const lesson = await this.lessonRepo.findOne({ where: { id: lessonId } });
    if (!lesson) throw new NotFoundException('Dars topilmadi');
    const pairs = await this.pairRepo.find({
      where: { id: In(pairIds) },
      relations: ['vocabulary', 'translation', 'category'],
    });
    if (!pairs.length) return { added: 0, skipped: 0 };
    const examples = await this.exampleRepo.find({
      where: { pairId: In(pairs.map((p) => p.id)) },
      order: { orderIndex: 'ASC' },
    });
    const items: MeaningInput[] = pairs.map((p) => {
      const ex = examples.find((e) => e.pairId === p.id);
      return {
        word: p.vocabulary.word,
        translation: p.translation.word,
        ipa: p.vocabulary.ipa ?? undefined,
        pos: p.pos ?? p.vocabulary.pos ?? undefined,
        imageUrl: p.imageUrl ?? p.vocabulary.imageUrl ?? undefined,
        collocations: p.collocations ?? [],
        category: p.category?.name,
        exampleEn: ex?.englishText,
        exampleUz: ex?.uzbekText ?? undefined,
      };
    });
    const res = await this.ds.transaction((m) =>
      this.vocabularyService.saveMeanings(
        m,
        lessonId,
        lesson.vocabSetNo ?? 1,
        items,
      ),
    );
    return { added: res.pairIds.length, skipped: res.skipped };
  }

  /** «Darsdan chiqarish» — tanlangan ma'nolar o'chiriladi (o'quvchi progressi bilan) */
  async removePairs(pairIds: string[]) {
    let removed = 0;
    for (const id of pairIds) {
      try {
        await this.vocabularyService.deletePair(id);
        removed++;
      } catch {
        /* allaqachon o'chirilgan */
      }
    }
    return { removed };
  }

  /** Darslar ro'yxati (Darsga qo'shish va Excel yuklash oynalari) — joriy so'zlar soni bilan */
  async lessonOptions() {
    const rows: any[] = await this.ds.query(
      `SELECT l.id, l.lesson_name AS title, ${CODE_SQL} AS code,
              (SELECT COUNT(*) FROM vocabulary_relations r JOIN vocabularys s ON s.id = r.vocabulary_id
                WHERE s.lesson_id = l.id AND s.set_no = l.vocab_set_no AND s.lang = 'en')::int AS words
         FROM lessons l LEFT JOIN units u ON u.id = l.unit_id
        ORDER BY u.number NULLS LAST, l.order_index`,
    );
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      code: r.code,
      words: Number(r.words ?? 0),
    }));
  }

  // ─── Excel'dan yuklash ─────────────────────────────────────────────────────

  /**
   * 1-qadam «Qayerga» tanlangan, 2-qadam «Tekshiruv» (`dryRun`), 3-qadam «Natija».
   * Har qator holati: `new` — qo'shiladi, `exists` — darsda bor (o'tkaziladi), `duplicate` — faylda takror,
   * `error` — bo'sh so'z/tarjima yoki «Dars» ustunidagi dars topilmadi.
   */
  async importVocabulary(dto: ImportVocabularyDto) {
    const lessons = await this.lessonOptions();
    const byCode = new Map<string, (typeof lessons)[number]>();
    for (const l of lessons) {
      if (l.code) byCode.set(String(l.code).toLowerCase(), l);
      if (l.title) byCode.set(commentKey(l.title), l);
    }
    const fixed =
      dto.target === 'lesson'
        ? lessons.find((l) => l.id === dto.lessonId)
        : null;
    if (dto.target === 'lesson' && !fixed)
      throw new NotFoundException('Dars topilmadi');
    const resolveLesson = (raw?: string) => {
      const k = commentKey(String(raw ?? ''))
        .replace(/[-\s]*dars$/, '')
        .trim();
      return k
        ? (byCode.get(k) ?? byCode.get(commentKey(String(raw))) ?? null)
        : null;
    };

    // har qatorni darsga ajratish va tekshirish
    const seen = new Set<string>();
    type Row = {
      i: number;
      lessonId: string | null;
      lessonCode: string | null;
      status: 'new' | 'exists' | 'duplicate' | 'error';
      error?: string;
      item: MeaningInput;
    };
    const rows: Row[] = dto.rows.map((r, i) => {
      const item: MeaningInput = {
        ...r,
        word: (r.word ?? '').trim(),
        translation: (r.translation ?? '').trim(),
      };
      const l =
        dto.target === 'lesson'
          ? fixed
          : dto.target === 'column'
            ? resolveLesson(r.lesson)
            : null;
      const base = {
        i,
        lessonId: l?.id ?? null,
        lessonCode: l?.code ?? null,
        item,
      };
      if (!item.word || !item.translation)
        return { ...base, status: 'error', error: "So'z yoki tarjima bo'sh" };
      if (dto.target === 'column' && !l)
        return {
          ...base,
          status: 'error',
          error: r.lesson?.trim()
            ? `«${r.lesson.trim()}» darsi topilmadi`
            : "«Dars» ustuni bo'sh",
        };
      const k = `${base.lessonId ?? '-'}|${meaningKey(item.word, item.translation)}`;
      if (seen.has(k)) return { ...base, status: 'duplicate' };
      seen.add(k);
      return { ...base, status: 'new' };
    });

    // «Qo'shish» rejimida darsda allaqachon bor ma'nolar
    if (dto.mode === 'add') {
      const keys = await this.existingKeys([
        ...new Set(
          rows.filter((r) => r.status === 'new').map((r) => r.lessonId),
        ),
      ]);
      for (const r of rows) {
        if (
          r.status === 'new' &&
          keys.has(
            `${r.lessonId ?? '-'}|${meaningKey(r.item.word, r.item.translation)}`,
          )
        )
          r.status = 'exists';
      }
    }

    const groups = new Map<string, Row[]>();
    for (const r of rows.filter((x) => x.status === 'new')) {
      const k = r.lessonId ?? '-';
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    const catNames = [
      ...new Set(
        rows
          .filter((r) => r.status === 'new')
          .map((r) => normCategoryName(r.item.category ?? ''))
          .filter(Boolean),
      ),
    ];
    const known: { name: string }[] = catNames.length
      ? await this.ds.query(
          `SELECT name FROM vocabulary_categories WHERE lower(name) = ANY($1::text[])`,
          [catNames.map((n) => n.toLowerCase())],
        )
      : [];
    const knownSet = new Set(known.map((k) => k.name.toLowerCase()));
    const summary = {
      mode: dto.mode,
      total: rows.length,
      add: rows.filter((r) => r.status === 'new').length,
      exists: rows.filter((r) => r.status === 'exists').length,
      duplicate: rows.filter((r) => r.status === 'duplicate').length,
      errors: rows.filter((r) => r.status === 'error').length,
      newCategories: catNames.filter((n) => !knownSet.has(n.toLowerCase())),
      lessons: [...groups.entries()].map(([id, list]) => {
        const l = lessons.find((x) => x.id === id);
        return {
          id: l?.id ?? null,
          code: l?.code ?? null,
          title: l?.title ?? 'Darssiz',
          add: list.length,
          current: l?.words ?? 0,
        };
      }),
      rows: rows
        .filter((r) => r.status !== 'new')
        .slice(0, 200)
        .map((r) => ({
          row: r.i + 2,
          word: r.item.word,
          translation: r.item.translation,
          status: r.status,
          error: r.error ?? null,
          lessonCode: r.lessonCode,
        })),
    };
    if (dto.dryRun) return { ...summary, applied: false };

    let created = 0;
    let skipped = 0;
    for (const [lessonId, list] of groups) {
      const items = list.map((r) => r.item);
      if (dto.mode === 'replace' && lessonId !== '-') {
        const res = await this.vocabularyService.replaceLessonVocabulary(
          lessonId,
          items,
        );
        created += res.created;
      } else {
        const lesson =
          lessonId === '-'
            ? null
            : await this.lessonRepo.findOne({ where: { id: lessonId } });
        const res = await this.ds.transaction((m) =>
          this.vocabularyService.saveMeanings(
            m,
            lesson?.id ?? null,
            lesson?.vocabSetNo ?? 1,
            items,
          ),
        );
        created += res.pairIds.length;
        skipped += res.skipped;
        this.vocabularyService.voiceInBackground(res.newEnWords);
      }
    }
    return { ...summary, applied: true, created, skipped };
  }

  /** Darslarning faol to'plamidagi ma'no kalitlari: `lessonId|so'z|tarjima` ('-' — darssiz) */
  private async existingKeys(lessonIds: (string | null)[]) {
    const ids = lessonIds.filter((x): x is string => !!x);
    const withFree = lessonIds.some((x) => x === null);
    if (!ids.length && !withFree) return new Set<string>();
    const rows: { k: string }[] = await this.ds.query(
      `SELECT COALESCE(src.lesson_id::text, '-') || '|' || ${MEANING_KEY_SQL()} AS k
         FROM vocabulary_relations r
         JOIN vocabularys src ON src.id = r.vocabulary_id AND src.lang = 'en'
         JOIN vocabularys trg ON trg.id = r.translation_id
         LEFT JOIN lessons l ON l.id = src.lesson_id
        WHERE (src.lesson_id = ANY($1::uuid[]) AND src.set_no = l.vocab_set_no) OR ($2 AND src.lesson_id IS NULL)`,
      [ids, withFree],
    );
    return new Set(rows.map((r) => r.k));
  }
}
