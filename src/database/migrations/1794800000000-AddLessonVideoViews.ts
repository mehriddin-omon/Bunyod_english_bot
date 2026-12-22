import { MigrationInterface, QueryRunner } from 'typeorm';

/** Dars videosini ko'rish foizi (2026-12-22): o'quvchi + video = bitta qator, 85% — «ko'rildi» */
export class AddLessonVideoViews1794800000000 implements MigrationInterface {
  name = 'AddLessonVideoViews1794800000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS lesson_video_views (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        video_id uuid NOT NULL REFERENCES lesson_videos(id) ON DELETE CASCADE,
        lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
        watched_sec int NOT NULL DEFAULT 0,
        duration_sec int NOT NULL DEFAULT 0,
        percent int NOT NULL DEFAULT 0,
        completed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_lesson_video_views_user_video" ON lesson_video_views (user_id, video_id)`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_lesson_video_views_lesson" ON lesson_video_views (lesson_id)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS lesson_video_views`);
  }
}
