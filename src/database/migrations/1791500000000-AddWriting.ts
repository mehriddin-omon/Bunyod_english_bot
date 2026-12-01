import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-11) WRITING bo'limi — milliy sertifikat formati (Part 1: 1.1 + 1.2, Part 2).
 *   lesson_writing_tasks  — teacher bergan topshiriq (darsda bitta part1, bitta part2)
 *   writing_submissions   — o'quvchi ishi (o'quvchi + topshiriq + item_no)
 *   lesson_progress.writing_score — dars balli formulasidagi «Writing» kartasi
 */
export class AddWriting1791500000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "lesson_writing_tasks" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "lesson_id" uuid NOT NULL REFERENCES "lessons"("id") ON DELETE CASCADE,
        "kind" varchar(10) NOT NULL,
        "context" text,
        "source_text" text,
        "genre" varchar(20),
        "items" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "order_index" int NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_lesson_writing_tasks_lesson_kind" ON "lesson_writing_tasks" ("lesson_id", "kind")`,
    );

    await q.query(`
      CREATE TABLE IF NOT EXISTS "writing_submissions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "lesson_id" uuid NOT NULL REFERENCES "lessons"("id") ON DELETE CASCADE,
        "task_id" uuid REFERENCES "lesson_writing_tasks"("id") ON DELETE SET NULL,
        "item_no" varchar(10) NOT NULL,
        "title" varchar(200),
        "prompt" text,
        "min_words" int NOT NULL DEFAULT 0,
        "max_words" int NOT NULL DEFAULT 0,
        "text" text NOT NULL,
        "word_count" int NOT NULL DEFAULT 0,
        "time_spent_sec" int NOT NULL DEFAULT 0,
        "status" varchar(20) NOT NULL DEFAULT 'pending',
        "scores" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "fixes" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "comment" text,
        "percent" int,
        "coins" int NOT NULL DEFAULT 0,
        "submitted_at" timestamptz NOT NULL,
        "graded_at" timestamptz,
        "graded_by" uuid,
        "seen_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_writing_submissions_user_task_item" ON "writing_submissions" ("user_id", "task_id", "item_no")`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_writing_submissions_status_submitted" ON "writing_submissions" ("status", "submitted_at")`,
    );
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_writing_submissions_lesson" ON "writing_submissions" ("lesson_id")`);

    await q.query(`ALTER TABLE "lesson_progress" ADD COLUMN IF NOT EXISTS "writing_score" int`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "lesson_progress" DROP COLUMN IF EXISTS "writing_score"`);
    await q.query(`DROP TABLE IF EXISTS "writing_submissions"`);
    await q.query(`DROP TABLE IF EXISTS "lesson_writing_tasks"`);
  }
}
