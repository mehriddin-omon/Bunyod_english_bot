import { MigrationInterface, QueryRunner } from 'typeorm';
import { VOCAB_MEANING_SQL } from '../vocab-meaning.sql';
import { VOCAB_FSRS_SQL } from '../vocab-fsrs.sql';

/**
 * (2026-12-20) LUG'AT XOTIRASI — FSRS-6 (Mehriddin qarori; loyiha hujjati «Lug'at: FSRS asosidagi
 * yodlanganlik va takror»). So'z foizi endi umrbod «to'g'ri ulushi» emas, xotira mustahkamligi.
 *  - user_vocabulary_progress.fsrs_* ustunlari, logga user_id/created_at/graded, relations.recall_*;
 *  - SQL funksiyalari vocab_recall / vocab_interval_days / vocab_mem_hard (TS qoidasining nusxasi);
 *  - triggerlar fsrs ustunlarini ham qardosh nusxalarga ko'chiradi (vocab-meaning.sql.ts qayta bajariladi);
 *  - mavjud holat hisoblagichlardan taxminiy tiklanadi, zaxira `user_vocabulary_progress_bak_1794100000000`.
 */
export class VocabFsrs1794100000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    for (const sql of VOCAB_FSRS_SQL.slice(0, 3)) await q.query(sql); // ustunlar
    for (const sql of VOCAB_MEANING_SQL) await q.query(sql); // triggerlar yangi ustunlar bilan
    for (const sql of VOCAB_FSRS_SQL.slice(3)) await q.query(sql); // funksiyalar + tiklash
  }

  /**
   * Funksiyalar olib tashlanadi; ustunlar va zaxira QOLADI (eski kod ularni ko'rmaydi).
   * Eski holatga to'liq qaytish: user_vocabulary_progress ni zaxiradan qo'lda tiklash.
   */
  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DROP FUNCTION IF EXISTS vocab_mem_hard(double precision, timestamptz, smallint, timestamptz)`,
    );
    await q.query(
      `DROP FUNCTION IF EXISTS vocab_interval_days(double precision)`,
    );
    await q.query(
      `DROP FUNCTION IF EXISTS vocab_recall(double precision, timestamptz, timestamptz)`,
    );
  }
}
