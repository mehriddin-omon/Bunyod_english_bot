import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-20) Kun iborasi darsga bog'lanadi (Bunyod B11, Mehriddin: A variant).
 * `phrases.lesson_id` ixtiyoriy: NULL — hammaga (avvalgidek), bor bo'lsa — faqat shu darsga
 * yetib kelgan o'quvchiga; joriy dars iboralari Bosh sahifada kun bo'yicha almashadi.
 */
export class AddPhraseLesson1794000000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "phrases" ADD COLUMN IF NOT EXISTS "lesson_id" uuid NULL`);
    await q.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_phrases_lesson') THEN
          ALTER TABLE "phrases" ADD CONSTRAINT "FK_phrases_lesson"
            FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE SET NULL;
        END IF;
      END $$`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_phrases_lesson" ON "phrases" ("lesson_id")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_phrases_lesson"`);
    await q.query(`ALTER TABLE "phrases" DROP CONSTRAINT IF EXISTS "FK_phrases_lesson"`);
    await q.query(`ALTER TABLE "phrases" DROP COLUMN IF EXISTS "lesson_id"`);
  }
}
