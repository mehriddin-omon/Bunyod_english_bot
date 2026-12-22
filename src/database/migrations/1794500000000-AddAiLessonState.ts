import { MigrationInterface, QueryRunner } from 'typeorm';

/** Professor Dino — bosqichli dars rejimi (2026-12-22): suhbat holati va navbat qo'shimchasi (izoh, so'z kartasi, bosqich) */
export class AddAiLessonState1794500000000 implements MigrationInterface {
  name = 'AddAiLessonState1794500000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE ai_sessions ADD COLUMN IF NOT EXISTS lesson_state jsonb`);
    await q.query(`ALTER TABLE ai_turns ADD COLUMN IF NOT EXISTS meta jsonb`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE ai_turns DROP COLUMN IF EXISTS meta`);
    await q.query(`ALTER TABLE ai_sessions DROP COLUMN IF EXISTS lesson_state`);
  }
}
