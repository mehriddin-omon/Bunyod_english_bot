import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * MENING SO'ZLARIM (2026-11): o'quvchi o'zi qo'shgan lug'at (ReviewLenta'ga qo'shiladi).
 * Development'da `synchronize: true` o'zi yaratadi; bu production uchun.
 */
export class AddUserWords1791100000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "user_words" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "user_id" uuid NOT NULL,
        "en" varchar(100) NOT NULL,
        "uz" varchar(300) NOT NULL,
        "example" varchar(500),
        "srs_level" integer NOT NULL DEFAULT 0,
        "srs_due_at" timestamptz NOT NULL DEFAULT now(),
        "last_reviewed_at" timestamptz,
        CONSTRAINT "PK_user_words" PRIMARY KEY ("id"),
        CONSTRAINT "FK_user_words_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_user_words_user_en" ON "user_words" ("user_id", "en")`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_user_words_user_due" ON "user_words" ("user_id", "srs_due_at")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "user_words"`);
  }
}
