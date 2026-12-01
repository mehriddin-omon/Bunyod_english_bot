import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-11) Dars konstruktori qayta ishlandi:
 * 1) `lessons.group_id` olib tashlandi — darslar guruhga biriktirilmaydi (hech bir so'rov bu ustunga tayanmagan).
 * 2) `lesson_videos` — dars ichidagi video material (Video bloki).
 */
export class LessonVideosDropLessonGroup1791200000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "lessons" DROP COLUMN IF EXISTS "group_id"`);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "lesson_videos" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "lesson_id" uuid NOT NULL REFERENCES "lessons"("id") ON DELETE CASCADE,
        "title" varchar NOT NULL DEFAULT '',
        "description" text,
        "source" varchar NOT NULL DEFAULT 'upload',
        "video_url" varchar,
        "youtube_id" varchar,
        "duration_seconds" int,
        "thumbnail_url" varchar,
        "chapters" jsonb,
        "order_index" int NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_lesson_videos_lesson" ON "lesson_videos" ("lesson_id")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "lesson_videos"`);
    await q.query(`
      ALTER TABLE "lessons"
        ADD COLUMN IF NOT EXISTS "group_id" uuid REFERENCES "groups"("id") ON DELETE SET NULL
    `);
  }
}
