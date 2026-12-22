import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Professor Dino — FAOL vaqt (2026-12-22): taymer, kunlik chegara, coin va statistika faqat gapirish,
 * javob kutish va Dino ovozi bo'yicha. Eski suhbatlarda faol vaqt = yozilgan davomiylik.
 */
export class AddAiActiveSec1794400000000 implements MigrationInterface {
  name = 'AddAiActiveSec1794400000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE ai_sessions ADD COLUMN IF NOT EXISTS active_sec int NOT NULL DEFAULT 0`);
    await q.query(`UPDATE ai_sessions SET active_sec = COALESCE(duration_sec, 0) WHERE active_sec = 0`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE ai_sessions DROP COLUMN IF EXISTS active_sec`);
  }
}
