import { MigrationInterface, QueryRunner } from 'typeorm';

/** Dars metodika kartasi (2026-12-22): Professor Dino darsni teacher uslubida o'qitadi */
export class AddLessonAiCards1794600000000 implements MigrationInterface {
  name = 'AddLessonAiCards1794600000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS lesson_ai_cards (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        lesson_id uuid NOT NULL UNIQUE REFERENCES lessons(id) ON DELETE CASCADE,
        card jsonb NOT NULL,
        status varchar(16) NOT NULL DEFAULT 'draft',
        source_name varchar(200),
        updated_by uuid
      )`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS lesson_ai_cards`);
  }
}
