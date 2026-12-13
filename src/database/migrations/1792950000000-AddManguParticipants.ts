import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-12) MANGU 3.0 — guruh bellashuvi.
 *
 * 1. `mangu_participants` — har o'yinchi alohida qator (`mangu-participant.entity.ts` bilan aynan bir xil).
 * 2. `mangu_matches.deadline_at` — o'yin shu vaqtdan keyin kimnidir kutmasdan yakunlanadi.
 * 3. Eski 1×1 bellashuvlar ko'chiriladi (player1 → chaqiruvchi, player2 → raqib), shunda
 *    eski natijalar ham yangi kod bilan o'qiladi. Idempotent (ON CONFLICT DO NOTHING).
 */
export class AddManguParticipants1792950000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "mangu_participants" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "match_id" uuid NOT NULL REFERENCES "mangu_matches"("id") ON DELETE CASCADE,
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "is_host" boolean NOT NULL DEFAULT false,
        "status" varchar(16) NOT NULL DEFAULT 'invited',
        "answers" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "progress" int NOT NULL DEFAULT 0,
        "score" int NOT NULL DEFAULT 0,
        "total_ms" int NOT NULL DEFAULT 0,
        "place" int NULL,
        "finished_at" timestamptz NULL,
        CONSTRAINT "PK_mangu_participants_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_mangu_participants_match_user" UNIQUE ("match_id", "user_id")
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_mangu_participants_user_status" ON "mangu_participants" ("user_id", "status")`,
    );
    await q.query(`ALTER TABLE "mangu_matches" ADD COLUMN IF NOT EXISTS "deadline_at" timestamptz NULL`);

    // Eski bellashuvlar: chaqiruvchi
    await q.query(`
      INSERT INTO "mangu_participants"
        ("match_id", "user_id", "is_host", "status", "answers", "progress", "score", "total_ms", "place", "finished_at")
      SELECT m.id, m.player1_id, true, 'accepted', m.player1_answers, m.player1_index, m.player1_score,
             COALESCE((SELECT SUM(COALESCE((a->>'elapsedMs')::int, 0)) FROM jsonb_array_elements(m.player1_answers) a), 0),
             CASE WHEN m.status = 'finished' THEN
               CASE WHEN m.winner_id IS NULL OR m.winner_id = m.player1_id THEN 1 ELSE 2 END
             END,
             CASE WHEN m.status = 'finished' THEN m.finished_at END
        FROM "mangu_matches" m
      ON CONFLICT ("match_id", "user_id") DO NOTHING
    `);
    // Eski bellashuvlar: raqib
    await q.query(`
      INSERT INTO "mangu_participants"
        ("match_id", "user_id", "is_host", "status", "answers", "progress", "score", "total_ms", "place", "finished_at")
      SELECT m.id, m.player2_id, false,
             CASE m.status
               WHEN 'waiting_opponent' THEN 'invited'
               WHEN 'declined' THEN 'declined'
               WHEN 'expired' THEN 'expired'
               ELSE 'accepted'
             END,
             m.player2_answers, m.player2_index, m.player2_score,
             COALESCE((SELECT SUM(COALESCE((a->>'elapsedMs')::int, 0)) FROM jsonb_array_elements(m.player2_answers) a), 0),
             CASE WHEN m.status = 'finished' THEN
               CASE WHEN m.winner_id IS NULL OR m.winner_id = m.player2_id THEN 1 ELSE 2 END
             END,
             CASE WHEN m.status = 'finished' THEN m.finished_at END
        FROM "mangu_matches" m
       WHERE m.player2_id IS NOT NULL AND m.player2_id <> m.player1_id
      ON CONFLICT ("match_id", "user_id") DO NOTHING
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "mangu_participants"`);
    await q.query(`ALTER TABLE "mangu_matches" DROP COLUMN IF EXISTS "deadline_at"`);
  }
}
