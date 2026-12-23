import { MigrationInterface, QueryRunner } from 'typeorm';

/** (2026-12-23) Dars ro'yxati yagona: chala qoralama ham o'z o'rnida turadi (`exercise_documents.position`). */
export class AddExerciseDocumentPosition1794900000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "exercise_documents" ADD COLUMN IF NOT EXISTS "position" int NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "exercise_documents" DROP COLUMN IF EXISTS "position"`);
  }
}
