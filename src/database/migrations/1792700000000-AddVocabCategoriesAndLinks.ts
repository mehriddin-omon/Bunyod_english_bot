import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-09) Lug'at ma'nolari — yakuniy sxema («bir bog'lanish = bir karta»):
 *
 * - `vocabulary_categories` — TO'PLAMLAR (Sayohat, Oila, Mevalar…): nom (lower() bo'yicha noyob),
 *   belgi: `icon` + `color` yoki `image_url` (rasm/stiker).
 * - `vocabulary_relations` (bitta ma'no = bitta lenta kartasi): `category_id`, `collocations` (jsonb),
 *   ma'noning o'z `pos` va `image_url`i (bo'sh bo'lsa so'znikidan olinadi).
 * - `vocabulary_meaning_links` — sinonim/antonim MA'NOLAR orasida, ikki tomonlama, bitta qator:
 *   kalit `so'z|tarjima` (kichik harf) — dars lug'ati yangi to'plamga almashtirilsa ham bog'lanish yo'qolmaydi.
 *   Eski so'z darajasidagi `vocabulary_synonyms/antonyms` ma'lumoti shu jadvalga ko'chiriladi (eski jadvallar qoladi).
 *
 * Ishlab chiqish bazasida avvalgi (o'chirilgan) 1792600000000 migratsiyasi ishlagan bo'lsa ham to'g'ri ishlaydi:
 * `vocabulary_topics` → `vocabulary_categories`, `topic_id` → `category_id`, matnli synonyms/antonyms o'chadi.
 */
export class AddVocabCategoriesAndLinks1792700000000
  implements MigrationInterface
{
  public async up(q: QueryRunner): Promise<void> {
    // 1. To'plamlar
    await q.query(`
      DO $$ BEGIN
        IF to_regclass('public.vocabulary_topics') IS NOT NULL AND to_regclass('public.vocabulary_categories') IS NULL THEN
          ALTER TABLE "vocabulary_topics" RENAME TO "vocabulary_categories";
          ALTER TABLE "vocabulary_categories" RENAME CONSTRAINT "PK_vocabulary_topics" TO "PK_vocabulary_categories";
          ALTER INDEX IF EXISTS "UQ_vocab_topic_name" RENAME TO "UQ_vocab_category_name";
        END IF;
      END $$`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS "vocabulary_categories" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "name" varchar(80) NOT NULL,
        "order_index" int NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_vocabulary_categories" PRIMARY KEY ("id")
      )`);
    await q.query(
      `ALTER TABLE "vocabulary_categories" ADD COLUMN IF NOT EXISTS "icon" varchar(40) NULL`,
    );
    await q.query(
      `ALTER TABLE "vocabulary_categories" ADD COLUMN IF NOT EXISTS "color" varchar(20) NULL`,
    );
    await q.query(
      `ALTER TABLE "vocabulary_categories" ADD COLUMN IF NOT EXISTS "image_url" varchar NULL`,
    );
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_vocab_category_name" ON "vocabulary_categories" (lower("name"))`,
    );

    // 2. Ma'no (juftlik) ustunlari
    await q.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'vocabulary_relations' AND column_name = 'topic_id') THEN
          ALTER TABLE "vocabulary_relations" DROP CONSTRAINT IF EXISTS "FK_vocab_rel_topic";
          DROP INDEX IF EXISTS "IDX_vocab_rel_topic_id";
          ALTER TABLE "vocabulary_relations" RENAME COLUMN "topic_id" TO "category_id";
        END IF;
      END $$`);
    await q.query(
      `ALTER TABLE "vocabulary_relations" ADD COLUMN IF NOT EXISTS "category_id" uuid NULL`,
    );
    await q.query(`
      DO $$ BEGIN
        ALTER TABLE "vocabulary_relations" ADD CONSTRAINT "FK_vocab_rel_category"
          FOREIGN KEY ("category_id") REFERENCES "vocabulary_categories"("id") ON DELETE SET NULL;
      EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_vocab_rel_category_id" ON "vocabulary_relations" ("category_id")`,
    );
    await q.query(
      `ALTER TABLE "vocabulary_relations" ADD COLUMN IF NOT EXISTS "collocations" jsonb NOT NULL DEFAULT '[]'`,
    );
    await q.query(
      `ALTER TABLE "vocabulary_relations" ADD COLUMN IF NOT EXISTS "pos" varchar NULL`,
    );
    await q.query(
      `ALTER TABLE "vocabulary_relations" ADD COLUMN IF NOT EXISTS "image_url" varchar NULL`,
    );
    await q.query(
      `ALTER TABLE "vocabulary_relations" DROP COLUMN IF EXISTS "synonyms"`,
    );
    await q.query(
      `ALTER TABLE "vocabulary_relations" DROP COLUMN IF EXISTS "antonyms"`,
    );

    // 3. Ma'nolar orasidagi bog'lanish (sinonim / antonim), ikki tomonlama: a_key < b_key
    await q.query(`
      CREATE TABLE IF NOT EXISTS "vocabulary_meaning_links" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "a_key" varchar(400) NOT NULL,
        "b_key" varchar(400) NOT NULL,
        "kind" varchar(3) NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_vocabulary_meaning_links" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_vocab_link_kind" CHECK ("kind" IN ('syn', 'ant')),
        CONSTRAINT "CHK_vocab_link_order" CHECK ("a_key" < "b_key"),
        CONSTRAINT "UQ_vocab_link_pair" UNIQUE ("a_key", "b_key")
      )`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_vocab_link_b_key" ON "vocabulary_meaning_links" ("b_key")`,
    );

    // 4. Eski so'z darajasidagi sinonim/antonim → har so'zning BIRINCHI ma'nosi orasida bog'lanish
    for (const [table, col, kind] of [
      ['vocabulary_synonyms', 'synonym_id', 'syn'],
      ['vocabulary_antonyms', 'antonym_id', 'ant'],
    ]) {
      if (!(await q.hasTable(table))) continue;
      await q.query(`
        WITH first_key AS (
          SELECT DISTINCT ON (r.vocabulary_id) r.vocabulary_id,
                 regexp_replace(lower(trim(src.word)), '\\s+', ' ', 'g') || '|' ||
                 regexp_replace(lower(trim(trg.word)), '\\s+', ' ', 'g') AS k
            FROM vocabulary_relations r
            JOIN vocabularys src ON src.id = r.vocabulary_id
            JOIN vocabularys trg ON trg.id = r.translation_id
           ORDER BY r.vocabulary_id, r.created_at
        )
        INSERT INTO vocabulary_meaning_links (a_key, b_key, kind)
        SELECT LEAST(a.k, b.k), GREATEST(a.k, b.k), '${kind}'
          FROM "${table}" t
          JOIN first_key a ON a.vocabulary_id = t.vocabulary_id
          JOIN first_key b ON b.vocabulary_id = t."${col}"
         WHERE a.k <> b.k
        ON CONFLICT ("a_key", "b_key") DO NOTHING`);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "vocabulary_meaning_links"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_vocab_rel_category_id"`);
    await q.query(
      `ALTER TABLE "vocabulary_relations" DROP CONSTRAINT IF EXISTS "FK_vocab_rel_category"`,
    );
    await q.query(
      `ALTER TABLE "vocabulary_relations" DROP COLUMN IF EXISTS "category_id"`,
    );
    await q.query(
      `ALTER TABLE "vocabulary_relations" DROP COLUMN IF EXISTS "collocations"`,
    );
    await q.query(
      `ALTER TABLE "vocabulary_relations" DROP COLUMN IF EXISTS "pos"`,
    );
    await q.query(
      `ALTER TABLE "vocabulary_relations" DROP COLUMN IF EXISTS "image_url"`,
    );
    await q.query(`DROP TABLE IF EXISTS "vocabulary_categories"`);
  }
}
