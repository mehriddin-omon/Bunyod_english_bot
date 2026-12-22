import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-19) Universal muharrir: server qoralamasi va mashq holati (Bunyod B1/B4, Mehriddin tasdig'i).
 * - `exercises.status` — 'draft' | 'published'. MAVJUD mashqlar 'published' (DEFAULT) — o'quvchida hech narsa yo'qolmaydi.
 *   O'quvchiga faqat 'published' beriladi.
 * - `exercise_documents` — muharrir hujjati (bir ekran = bir fayl, JSON). Chala/xatoli hujjat ham saqlanadi;
 *   `status` — tashqi holat (dars ro'yxatidagi «Nashr / Qoralama»), «Saqlash» uni o'zgartirmaydi.
 */
export class AddExerciseStatusAndDocuments1793700000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "exercises" ADD COLUMN IF NOT EXISTS "status" varchar(16) NOT NULL DEFAULT 'published'`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_exercises_owner_status" ON "exercises" ("owner_block_id", "status")`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS "exercise_documents" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "lesson_id" uuid NOT NULL,
        "block_id" uuid NOT NULL,
        "screen" varchar(80) NOT NULL,
        "title" varchar(200) NULL,
        "doc" jsonb NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'draft',
        "synced" boolean NOT NULL DEFAULT true,
        "updated_by" uuid NULL,
        CONSTRAINT "PK_exercise_documents" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_exercise_documents_block_screen" UNIQUE ("block_id", "screen"),
        CONSTRAINT "FK_exercise_documents_lesson" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_exercise_documents_lesson" ON "exercise_documents" ("lesson_id")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "exercise_documents"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_exercises_owner_status"`);
    await q.query(`ALTER TABLE "exercises" DROP COLUMN IF EXISTS "status"`);
  }
}
