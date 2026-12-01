import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12) READING OVOZI — `tts_section_voices` ga 'reading' qatori (yangi jadval/ustun yo'q).
 * Boshlang'ich ovoz — Hope (lug'at ovozi bilan bir xil); teacher «AI» sahifasida almashtiradi.
 */
export class AddReadingVoice1792100000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      INSERT INTO "tts_section_voices" ("section", "voice_ref")
      SELECT 'reading', "id" FROM "tts_voices" WHERE "voice_id" = 'tnSpp4vdxKPjI9w0GnoV'
      ON CONFLICT ("section") DO NOTHING
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DELETE FROM "tts_section_voices" WHERE "section" = 'reading'`);
  }
}
