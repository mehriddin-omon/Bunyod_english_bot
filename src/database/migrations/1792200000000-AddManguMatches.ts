import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12) MANGU — `mangu_matches` jadvali.
 *
 * Mangu (2026-11) faqat dev'da `synchronize` bilan yaratilgan edi, production'da migratsiyasi
 * YO'Q edi → `POST /mangu/matches` «relation "mangu_matches" does not exist» bilan 500 berardi.
 * Idempotent: jadval qisman bo'lsa ham yetishmagan ustunlar qo'shiladi. Ustunlar —
 * `mangu-match.entity.ts` bilan aynan bir xil.
 */
export class AddManguMatches1792200000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "mangu_matches" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_mangu_matches_id" PRIMARY KEY ("id")
      )
    `);
    const cols: Array<[string, string]> = [
      ['mode', `varchar(16) NOT NULL DEFAULT 'vocab'`],
      ['types', `jsonb NOT NULL DEFAULT '[]'::jsonb`],
      ['lesson_ids', `jsonb NOT NULL DEFAULT '[]'::jsonb`],
      ['word_count', `int NOT NULL DEFAULT 15`],
      ['word_ids', `jsonb NOT NULL DEFAULT '[]'::jsonb`],
      ['questions', `jsonb NOT NULL DEFAULT '[]'::jsonb`],
      ['player1_answers', `jsonb NOT NULL DEFAULT '[]'::jsonb`],
      ['player2_answers', `jsonb NOT NULL DEFAULT '[]'::jsonb`],
      ['player1_index', `int NOT NULL DEFAULT 0`],
      ['player2_index', `int NOT NULL DEFAULT 0`],
      ['player1_id', `uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE`],
      ['player2_id', `uuid NULL REFERENCES "users"("id") ON DELETE SET NULL`],
      ['opponent_kind', `varchar(16) NOT NULL DEFAULT 'invite'`],
      ['group_id', `uuid NULL REFERENCES "groups"("id") ON DELETE SET NULL`],
      ['invite_code', `varchar(12) NULL`],
      ['status', `varchar(24) NOT NULL DEFAULT 'waiting_opponent'`],
      ['player1_score', `int NOT NULL DEFAULT 0`],
      ['player2_score', `int NOT NULL DEFAULT 0`],
      ['winner_id', `uuid NULL`],
      ['started_at', `timestamptz NULL`],
      ['finished_at', `timestamptz NULL`],
    ];
    for (const [name, def] of cols) {
      await q.query(`ALTER TABLE "mangu_matches" ADD COLUMN IF NOT EXISTS "${name}" ${def}`);
    }
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_mangu_matches_p1_status" ON "mangu_matches" ("player1_id", "status")`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_mangu_matches_p2_status" ON "mangu_matches" ("player2_id", "status")`,
    );
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_mangu_matches_invite_code" ON "mangu_matches" ("invite_code")
        WHERE "invite_code" IS NOT NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "mangu_matches"`);
  }
}
