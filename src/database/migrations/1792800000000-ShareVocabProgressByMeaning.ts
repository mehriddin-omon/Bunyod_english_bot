import { MigrationInterface, QueryRunner } from 'typeorm';
import { VOCAB_MEANING_SQL } from '../vocab-meaning.sql';

/**
 * (2026-12-09) BIR MA'NO = BITTA O'QUVCHI STATISTIKASI (Mehriddin qarori).
 *
 * «book = kitob» 1.1 va 1.2 darslarda bo'lsa, bazada ikki nusxa (ikki vocabulary_relation) bor,
 * `user_vocabulary_progress` esa pair_id bo'yicha. Endi bir ma'noning (so'z|tarjima) barcha
 * nusxalari bir xil natijaga ega:
 *  1. Mavjud natijalar birlashtiriladi (urinishlar qo'shiladi, holat — eng yuqorisi, SRS — oxirgi
 *     takrorlangan nusxadan) va ma'noning har bir nusxasiga yoziladi. Oldin zaxira jadvali olinadi:
 *     `user_vocabulary_progress_bak_1792800000000`.
 *  2. Triggerlar: bitta nusxa yangilansa — qolganlari ham (kod o'zgarmaydi, hamma yozuv joyi qamraladi);
 *     birinchi marta yaratilayotgan nusxa qardoshining natijasini oladi; darsga yangi nusxa
 *     qo'shilsa (Excel, almashtirish, yangi to'plam) — o'quvchilar natijasi unga ko'chiriladi.
 * SQL: `../vocab-meaning.sql.ts` (ilova ishga tushganda ham bajariladi).
 * Nusxani o'chirish (deletePair) faqat shu nusxaning yozuvini o'chiradi — qolganlari saqlanadi.
 */
export class ShareVocabProgressByMeaning1792800000000
  implements MigrationInterface
{
  public async up(q: QueryRunner): Promise<void> {
    for (const sql of VOCAB_MEANING_SQL) await q.query(sql);
  }

  /**
   * Triggerlar va funksiyalar olib tashlanadi. Birlashtirilgan natijalar qoladi; kerak bo'lsa
   * `user_vocabulary_progress_bak_1792800000000` zaxirasidan qo'lda tiklanadi.
   */
  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DROP TRIGGER IF EXISTS "trg_vocab_rel_copy_progress" ON "vocabulary_relations"`,
    );
    await q.query(
      `DROP TRIGGER IF EXISTS "trg_uvp_sync_siblings" ON "user_vocabulary_progress"`,
    );
    await q.query(
      `DROP TRIGGER IF EXISTS "trg_uvp_merge_on_insert" ON "user_vocabulary_progress"`,
    );
    await q.query(`DROP FUNCTION IF EXISTS vocab_rel_copy_progress()`);
    await q.query(`DROP FUNCTION IF EXISTS uvp_sync_siblings()`);
    await q.query(`DROP FUNCTION IF EXISTS uvp_merge_on_insert()`);
    await q.query(`DROP FUNCTION IF EXISTS vocab_meaning_key(uuid)`);
    await q.query(`DROP FUNCTION IF EXISTS vocab_sibling_pairs(uuid)`);
    await q.query(`DROP INDEX IF EXISTS "IDX_vocab_norm_word"`);
    await q.query(`DROP FUNCTION IF EXISTS vocab_norm(text)`);
  }
}
