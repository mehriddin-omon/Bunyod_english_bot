import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-11) TALAFFUZ — ElevenLabs. Google TTS va qurilma TTS'i (expo-speech) olib tashlandi.
 *   tts_audio — matn → mp3 keshi (bir matn bir marta generatsiya qilinadi)
 */
export class AddTtsAudio1791600000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "tts_audio" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "text_hash" varchar(64) NOT NULL,
        "text" text NOT NULL,
        "voice_id" varchar(64) NOT NULL,
        "model_id" varchar(64) NOT NULL,
        "url" varchar(200) NOT NULL,
        "chars" int NOT NULL DEFAULT 0,
        "words" jsonb,
        "created_by" uuid,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_tts_audio_text_hash" ON "tts_audio" ("text_hash")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_tts_audio_created_by_at" ON "tts_audio" ("created_by", "created_at")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "tts_audio"`);
  }
}
