import * as dotenv from 'dotenv';
dotenv.config();
import { Client } from 'pg';
import { HELP_ARTICLES_SQL } from './help-articles.sql';

/** «Qanday ishlaydi» birinchi maqolalari dev'da ham bo'lsin (jadval bo'sh bo'lsagina). synchronize'dan KEYIN. */
export async function ensureHelpArticles(): Promise<void> {
  const client = new Client({ connectionString: process.env.DB_URL });
  try {
    await client.connect();
    for (const sql of HELP_ARTICLES_SQL) await client.query(sql);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[ensureHelpArticles]', (e as Error).message);
  } finally {
    await client.end().catch(() => undefined);
  }
}
