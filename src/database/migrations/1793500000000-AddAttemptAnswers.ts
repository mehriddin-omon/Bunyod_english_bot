import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-18) Har urinishning javoblari — o'qituvchi «2-urinish · 83%» ni bosib, o'sha urinishda
 * qaysi savolga qanday javob berilganini ko'radi (Bunyod, 16-band).
 * `answers` = [{ id: exercise_items.id, a: berilgan javob, ok: to'g'rimi }]. Eski qatorlarda NULL —
 * teacher panel ularda faqat foizni ko'rsatadi.
 */
export class AddAttemptAnswers1793500000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "template_attempts" ADD COLUMN IF NOT EXISTS "answers" jsonb NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "template_attempts" DROP COLUMN IF EXISTS "answers"`);
  }
}
