import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-06) Ilovadagi lug'at bo'lagi sarlavhasida «Oxirgi urinish: … · N% to'g'ri».
 * `user_vocabulary_progress.last_attempt_at` — har javobda yangilanadi.
 * Eski yozuvlar uchun API last_reviewed_at / updated_at ga tushadi (to'ldirish shart emas).
 */
export class AddVocabLastAttemptAt1792500000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "user_vocabulary_progress" ADD COLUMN IF NOT EXISTS "last_attempt_at" timestamptz NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "user_vocabulary_progress" DROP COLUMN IF EXISTS "last_attempt_at"`);
  }
}
