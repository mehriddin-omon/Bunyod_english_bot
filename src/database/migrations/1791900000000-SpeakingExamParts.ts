import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-11-28) Speaking — milliy sertifikat formati: Part 1.1 / 1.2 / 2 / 3 qoliplari.
 * `lesson_speaking_tasks.parts` (jsonb) — `kind = 'exam'` bo'lganda Part'lar ro'yxati
 * (entity: lesson-speaking-task.entity.ts → SpeakingExamPart) va `write_first` — o'quvchi avval yozadimi
 * (false — imtihondagidek yozishsiz). Eski topshiriqlar o'zgarmaydi.
 */
export class SpeakingExamParts1791900000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "lesson_speaking_tasks" ADD COLUMN IF NOT EXISTS "parts" jsonb`);
    await q.query(`ALTER TABLE "lesson_speaking_tasks" ADD COLUMN IF NOT EXISTS "write_first" boolean NOT NULL DEFAULT false`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`UPDATE "lesson_speaking_tasks" SET "kind" = 'questions' WHERE "kind" = 'exam'`);
    await q.query(`ALTER TABLE "lesson_speaking_tasks" DROP COLUMN IF EXISTS "write_first"`);
    await q.query(`ALTER TABLE "lesson_speaking_tasks" DROP COLUMN IF EXISTS "parts"`);
  }
}
