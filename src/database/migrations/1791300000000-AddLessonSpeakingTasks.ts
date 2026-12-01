import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-11) Teacher bergan speaking topshirig'i — `lesson_speaking_tasks` (har darsga bitta).
 * O'quvchi ishi o'zgarmaydi: `speaking_submissions`, taskKey = `task:<id>`.
 */
export class AddLessonSpeakingTasks1791300000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "lesson_speaking_tasks" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "lesson_id" uuid NOT NULL REFERENCES "lessons"("id") ON DELETE CASCADE,
        "title" varchar NOT NULL DEFAULT '',
        "kind" varchar NOT NULL DEFAULT 'questions',
        "instructions" text,
        "questions" jsonb NOT NULL DEFAULT '[]',
        "hint" jsonb,
        "sample" jsonb,
        "max_sec" int NOT NULL DEFAULT 45,
        "min_words" int NOT NULL DEFAULT 2,
        "order_index" int NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_lesson_speaking_tasks_lesson" ON "lesson_speaking_tasks" ("lesson_id")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "lesson_speaking_tasks"`);
  }
}
