import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-19) Universal muharrir «Ochiq javob» (Mehriddin: Writing tekshiruviga ulash): o'quvchi yozgan javob
 * `writing_submissions` ga tushadi (taskId NULL, `exercise_item_id` — qolip savoli). Bitta o'quvchi + savol = bitta ish.
 */
export class AddWritingExerciseItem1793800000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "writing_submissions" ADD COLUMN IF NOT EXISTS "exercise_item_id" uuid NULL`);
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_writing_submissions_user_exitem" ON "writing_submissions" ("user_id", "exercise_item_id") WHERE "exercise_item_id" IS NOT NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "UQ_writing_submissions_user_exitem"`);
    await q.query(`ALTER TABLE "writing_submissions" DROP COLUMN IF EXISTS "exercise_item_id"`);
  }
}
