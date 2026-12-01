import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-11-23) Video bo'limlar ICHIDA: `section` (grammar | listening | reading | speaking) va
 * `exercise_key` (Grammatika mashqi tushuntirish videosi). Eski yozuvlarda ikkalasi null.
 */
export class LessonVideoSection1791400000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "lesson_videos" ADD COLUMN IF NOT EXISTS "section" varchar`);
    await q.query(`ALTER TABLE "lesson_videos" ADD COLUMN IF NOT EXISTS "exercise_key" varchar`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "lesson_videos" DROP COLUMN IF EXISTS "exercise_key"`);
    await q.query(`ALTER TABLE "lesson_videos" DROP COLUMN IF EXISTS "section"`);
  }
}
