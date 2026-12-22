import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-18) Yordam suhbatida rasm (skrinshot) yuborish — Bunyod, 9-band.
 * `image_url` — /upload/image orqali yuklangan rasm yo'li (/uploads/images/...).
 * `feedback_reports.reply` — admin nosozlik/taklif yuborgan foydalanuvchiga javobi (bildirishnoma bo'lib boradi).
 */
export class AddSupportImageAndReply1793600000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "image_url" varchar(500) NULL`);
    await q.query(`ALTER TABLE "feedback_reports" ADD COLUMN IF NOT EXISTS "reply" text NULL`);
    await q.query(`ALTER TABLE "feedback_reports" ADD COLUMN IF NOT EXISTS "replied_at" timestamptz NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "feedback_reports" DROP COLUMN IF EXISTS "replied_at"`);
    await q.query(`ALTER TABLE "feedback_reports" DROP COLUMN IF EXISTS "reply"`);
    await q.query(`ALTER TABLE "support_messages" DROP COLUMN IF EXISTS "image_url"`);
  }
}
