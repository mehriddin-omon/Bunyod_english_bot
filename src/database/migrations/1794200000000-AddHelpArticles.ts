import { MigrationInterface, QueryRunner } from 'typeorm';
import { HELP_ARTICLES_SQL } from '../help-articles.sql';

/**
 * (2026-12-20) «Qanday ishlaydi» qo'llanmasi (Mehriddin): `help_articles` + birinchi 4 ta lug'at maqolasi
 * (jadval bo'sh bo'lsagina). Teacher panel: /teacher/help. Ilova: GET /help/articles.
 */
export class AddHelpArticles1794200000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    for (const sql of HELP_ARTICLES_SQL) await q.query(sql);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "help_articles"`);
  }
}
