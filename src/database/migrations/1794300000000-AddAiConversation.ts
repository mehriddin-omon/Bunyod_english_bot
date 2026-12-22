import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-21) PROFESSOR DINO — AI ovozli suhbat: `ai_sessions`, `ai_turns`, `ai_user_settings`.
 * Ovoz fayllari SAQLANMAYDI — faqat matn va statistika. Kod: `src/modules/ai/`.
 */
export class AddAiConversation1794300000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "ai_sessions" (
        "id"                uuid NOT NULL DEFAULT gen_random_uuid(),
        "student_id"        uuid NOT NULL,
        "mood"              varchar(30) NOT NULL,
        "topic_type"        varchar(10) NOT NULL DEFAULT 'free',
        "lesson_id"         uuid,
        "scenario"          varchar(30),
        "level"             varchar(4) NOT NULL DEFAULT 'A2',
        "voice_gender"      varchar(10) NOT NULL DEFAULT 'male',
        "speed"             numeric(3,2) NOT NULL DEFAULT 1,
        "translate"         boolean NOT NULL DEFAULT true,
        "correct_now"       boolean NOT NULL DEFAULT true,
        "planned_minutes"   int NOT NULL DEFAULT 10,
        "started_at"        timestamptz NOT NULL DEFAULT now(),
        "last_turn_at"      timestamptz,
        "ended_at"          timestamptz,
        "duration_sec"      int NOT NULL DEFAULT 0,
        "turns_count"       int NOT NULL DEFAULT 0,
        "student_words"     int NOT NULL DEFAULT 0,
        "score"             int,
        "coins_awarded"     int NOT NULL DEFAULT 0,
        "summary"           jsonb,
        "stt_seconds"       numeric(10,2) NOT NULL DEFAULT 0,
        "tts_chars"         int NOT NULL DEFAULT 0,
        "input_tokens"      int NOT NULL DEFAULT 0,
        "output_tokens"     int NOT NULL DEFAULT 0,
        "cache_read_tokens" int NOT NULL DEFAULT 0,
        "est_cost_usd"      numeric(10,5) NOT NULL DEFAULT 0,
        "ended_reason"      varchar(20),
        "created_at"        timestamptz NOT NULL DEFAULT now(),
        "updated_at"        timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_ai_sessions" PRIMARY KEY ("id"),
        CONSTRAINT "FK_ai_sessions_student" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_ai_sessions_lesson" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE SET NULL
      )`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_ai_sessions_student_started" ON "ai_sessions" ("student_id", "started_at")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_ai_sessions_started" ON "ai_sessions" ("started_at")`);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "ai_turns" (
        "id"            uuid NOT NULL DEFAULT gen_random_uuid(),
        "session_id"    uuid NOT NULL,
        "idx"           int NOT NULL,
        "role"          varchar(10) NOT NULL,
        "text_en"       text NOT NULL,
        "text_uz"       text,
        "corrections"   jsonb,
        "new_words"     jsonb,
        "stt_ms"        int,
        "llm_ms"        int,
        "tts_ms"        int,
        "total_ms"      int,
        "audio_sec"     numeric(8,2),
        "tts_chars"     int NOT NULL DEFAULT 0,
        "input_tokens"  int NOT NULL DEFAULT 0,
        "output_tokens" int NOT NULL DEFAULT 0,
        "refusal"       boolean NOT NULL DEFAULT false,
        "created_at"    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_ai_turns" PRIMARY KEY ("id"),
        CONSTRAINT "FK_ai_turns_session" FOREIGN KEY ("session_id") REFERENCES "ai_sessions"("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_ai_turns_session_idx" ON "ai_turns" ("session_id", "idx")`);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "ai_user_settings" (
        "user_id"      uuid NOT NULL,
        "mood"         varchar(30) NOT NULL DEFAULT 'dostona',
        "voice_gender" varchar(10) NOT NULL DEFAULT 'male',
        "speed"        numeric(3,2) NOT NULL DEFAULT 1,
        "translate"    boolean NOT NULL DEFAULT true,
        "correct_now"  boolean NOT NULL DEFAULT true,
        "minutes"      int NOT NULL DEFAULT 10,
        "level"        varchar(4) NOT NULL DEFAULT 'A2',
        "consent_at"   timestamptz,
        "updated_at"   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_ai_user_settings" PRIMARY KEY ("user_id"),
        CONSTRAINT "FK_ai_user_settings_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
      )`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "ai_user_settings"`);
    await q.query(`DROP TABLE IF EXISTS "ai_turns"`);
    await q.query(`DROP TABLE IF EXISTS "ai_sessions"`);
  }
}
