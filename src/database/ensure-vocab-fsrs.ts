import * as dotenv from 'dotenv';
dotenv.config();
import { Client } from 'pg';
import { VOCAB_FSRS_SQL } from './vocab-fsrs.sql';

/**
 * Lug'at xotirasi (FSRS, 2026-12-20): SQL funksiyalari va bir martalik tiklash dev'da ham bo'lsin —
 * migratsiya ishlamagan bo'lsa ham. Idempotent; `ensureVocabMeaning()` dan KEYIN chaqiriladi.
 */
export async function ensureVocabFsrs(): Promise<void> {
  const client = new Client({ connectionString: process.env.DB_URL });
  try {
    await client.connect();
    for (const sql of VOCAB_FSRS_SQL) await client.query(sql);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[ensureVocabFsrs]', (e as Error).message);
  } finally {
    await client.end().catch(() => undefined);
  }
}
