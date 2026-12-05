import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-05) Grammatika bo'limining ARALASH tartibi: video, qoida kartalari va mashqlar
 * teacher xohlagan tartibda. `grammar_contents.layout` — tokenlar ro'yxati:
 * `v:<videoId>`, `rules`, `ex:<exerciseId>`. null — standart tartib (videolar → qoida → mashqlar).
 */
export class AddGrammarLayout1792400000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "grammar_contents" ADD COLUMN IF NOT EXISTS "layout" jsonb NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "grammar_contents" DROP COLUMN IF EXISTS "layout"`);
  }
}
