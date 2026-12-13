import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-12) YORDAM tabi + webinar banneri.
 * 1. `support_messages` — o'quvchi ↔ o'qituvchi shaxsiy suhbati (`support.entity.ts`).
 * 2. `feedback_reports` — «Dasturchiga»: nosozlik / taklif.
 * 3. `online_lessons.banner_url` — o'qituvchi yuklaydigan webinar banneri.
 * Idempotent (IF NOT EXISTS).
 */
export class AddSupport1793100000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "support_messages" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "student_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "teacher_id" uuid NULL,
        "sender_id" uuid NOT NULL,
        "sender_role" varchar(16) NOT NULL,
        "body" text NOT NULL,
        "topic" varchar(16) NULL,
        "context" varchar(200) NULL,
        "read_at" timestamptz NULL,
        CONSTRAINT "PK_support_messages_id" PRIMARY KEY ("id")
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_support_messages_student_created" ON "support_messages" ("student_id", "created_at")`,
    );
    await q.query(`
      CREATE TABLE IF NOT EXISTS "feedback_reports" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "kind" varchar(8) NOT NULL,
        "body" text NOT NULL,
        "meta" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "screenshot_url" varchar(500) NULL,
        "status" varchar(16) NOT NULL DEFAULT 'new',
        "admin_note" text NULL,
        "resolved_at" timestamptz NULL,
        CONSTRAINT "PK_feedback_reports_id" PRIMARY KEY ("id")
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_feedback_reports_status_created" ON "feedback_reports" ("status", "created_at")`,
    );
    await q.query(`ALTER TABLE "online_lessons" ADD COLUMN IF NOT EXISTS "banner_url" varchar(500) NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "online_lessons" DROP COLUMN IF EXISTS "banner_url"`);
    await q.query(`DROP TABLE IF EXISTS "feedback_reports"`);
    await q.query(`DROP TABLE IF EXISTS "support_messages"`);
  }
}
