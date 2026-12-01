import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-11) AI OVOZLAR — teacher panel «AI» sahifasi.
 *   tts_voices         — ElevenLabs ovozlari ro'yxati (ko'pi bilan 30 ta, servisda tekshiriladi)
 *   tts_section_voices — bo'lim → ovoz (hozir `vocabulary`; reading/listening/speaking keyin)
 * Boshlang'ich: Hope (lug'at ovozi) va Titan.
 */
export class AddTtsVoices1792000000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "tts_voices" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "voice_id" varchar(64) NOT NULL,
        "name" varchar(80) NOT NULL,
        "gender" varchar(20),
        "accent" varchar(60),
        "description" varchar(300),
        "preview_url" varchar(500),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_tts_voices_voice_id" ON "tts_voices" ("voice_id")`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS "tts_section_voices" (
        "section" varchar(30) PRIMARY KEY,
        "voice_ref" uuid NOT NULL REFERENCES "tts_voices"("id") ON DELETE RESTRICT,
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      INSERT INTO "tts_voices" ("voice_id", "name", "gender", "accent", "description") VALUES
        ('tnSpp4vdxKPjI9w0GnoV', 'Hope', 'female', 'American', 'Ayol ovozi, amerikacha talaffuz'),
        ('dtSEyYGNJqjrtBArPCVZ', 'Titan', 'male', 'American', 'Erkak ovozi, amerikacha talaffuz')
      ON CONFLICT ("voice_id") DO NOTHING
    `);
    await q.query(`
      INSERT INTO "tts_section_voices" ("section", "voice_ref")
      SELECT 'vocabulary', "id" FROM "tts_voices" WHERE "voice_id" = 'tnSpp4vdxKPjI9w0GnoV'
      ON CONFLICT ("section") DO NOTHING
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "tts_section_voices"`);
    await q.query(`DROP TABLE IF EXISTS "tts_voices"`);
  }
}
