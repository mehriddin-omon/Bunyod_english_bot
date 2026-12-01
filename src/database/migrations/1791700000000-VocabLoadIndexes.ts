import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-11-27) LUG'AT YUKLAMASI — 25-noyabrda 10 o'quvchi birga lug'at ishlaganda CPU 100% bo'lgan.
 * Tashqi kalit ustunlarida indeks yo'q edi (Postgres FK uchun indeksni o'zi yaratmaydi):
 *   user_vocabulary_progress.pair_id — `(user_id, pair_id)` indeksi faqat user bo'yicha ishlaydi;
 *     juftlik bo'yicha so'rov (va so'z o'chirilganda CASCADE) butun jadvalni o'qirdi
 *   vocabulary_examples.pair_id, vocabulary_relations.vocabulary_id / translation_id
 *
 * CONCURRENTLY ishlatilmaydi: `migration:run` hamma migratsiyani bitta tranzaksiyada bajaradi.
 * Indeks bir necha soniyada quriladi (yangilash paytida backend baribir qayta ishga tushadi).
 */
export class VocabLoadIndexes1791700000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_uvp_pair_id" ON "user_vocabulary_progress" ("pair_id")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_vocab_examples_pair_id" ON "vocabulary_examples" ("pair_id")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_vocab_rel_vocabulary_id" ON "vocabulary_relations" ("vocabulary_id")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_vocab_rel_translation_id" ON "vocabulary_relations" ("translation_id")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_uvp_pair_id"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_vocab_examples_pair_id"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_vocab_rel_vocabulary_id"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_vocab_rel_translation_id"`);
  }
}
