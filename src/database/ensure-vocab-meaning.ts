import * as dotenv from 'dotenv';
dotenv.config();
import { Client } from 'pg';
import { VOCAB_MEANING_SQL } from './vocab-meaning.sql';

/**
 * Ma'no bo'yicha umumiy natija (vocab_norm, vocab_meaning_key, triggerlar) dev'da ham bo'lsin —
 * migratsiya ishlamagan bo'lsa ham. Idempotent; TypeORM synchronize'dan KEYIN chaqiriladi.
 */
export async function ensureVocabMeaning(): Promise<void> {
  const client = new Client({ connectionString: process.env.DB_URL });
  try {
    await client.connect();
    for (const sql of VOCAB_MEANING_SQL) await client.query(sql);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[ensureVocabMeaning]', (e as Error).message);
  } finally {
    await client.end().catch(() => undefined);
  }
}
