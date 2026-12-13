import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-12) Ko'nikmalar — haftalik o'zgarish (+4%).
 * `skill_snapshots` — har o'quvchining har hafta (Toshkent, dushanba) bo'yicha OXIRGI ko'nikma foizlari.
 * GET /stats/my joriy haftani yangilaydi; o'zgarish = joriy foiz − oldingi haftaning oxirgi foizi.
 * Tarixni qayta tiklab bo'lmaydi (eng yaxshi natija, so'z holati ustidan yoziladi) — shuning uchun snapshot.
 */
export class AddSkillSnapshots1793400000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "skill_snapshots" (
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "week_start" date NOT NULL,
        "skills" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_skill_snapshots" PRIMARY KEY ("user_id", "week_start")
      )
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "skill_snapshots"`);
  }
}
