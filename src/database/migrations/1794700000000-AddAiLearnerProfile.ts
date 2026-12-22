import { MigrationInterface, QueryRunner } from 'typeorm';

/** Professor Dino «daftari» (2026-12-22): har o'quvchiga bitta qator — oxirgi AI darslar izi va so'z tuzatishlari */
export class AddAiLearnerProfile1794700000000 implements MigrationInterface {
  name = 'AddAiLearnerProfile1794700000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS ai_learner_profile (
        user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        lessons jsonb NOT NULL DEFAULT '[]'::jsonb,
        overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS ai_learner_profile`);
  }
}
