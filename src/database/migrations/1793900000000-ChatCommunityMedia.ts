import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-19) Yagona «Chat» bo'limi (Mehriddin, 20-band):
 * - `group_chats.kind` — 'group' (guruh chati) | 'community' («EduStar hamjamiyati», barcha o'quvchilar, bitta qator).
 *   Hamjamiyatda `group_id` yo'q — ustun NULL bo'la oladi.
 * - `slow_mode_sec` — o'quvchi ikki xabar orasida kutadigan soniya (hamjamiyatda 30).
 * - `students_media` — o'quvchi rasm/GIF yubora oladimi (guruhda o'qituvchi yoqadi; hamjamiyatda faqat xodimlar).
 * - `chat_messages.attachment` — {type:'image'|'gif', url, w?, h?}; matnsiz rasm bo'lishi mumkin (`body` = '').
 * - `support_messages.context_ref` — «Ustozga savol» qaysi dars/bo'limdan: {lessonId, tab, title?} (bosilsa dars ochiladi).
 * Hamjamiyat boshida e'lon kanali: `teacher_only = true` (xodimlar yozadi), keyin admin o'quvchilarga ochadi.
 */
export class ChatCommunityMedia1793900000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "group_chats" ADD COLUMN IF NOT EXISTS "kind" character varying(16) NOT NULL DEFAULT 'group'`);
    await q.query(`ALTER TABLE "group_chats" ADD COLUMN IF NOT EXISTS "slow_mode_sec" integer NOT NULL DEFAULT 0`);
    await q.query(`ALTER TABLE "group_chats" ADD COLUMN IF NOT EXISTS "students_media" boolean NOT NULL DEFAULT false`);
    await q.query(`ALTER TABLE "group_chats" ALTER COLUMN "group_id" DROP NOT NULL`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_group_chats_community" ON "group_chats" ("kind") WHERE "kind" = 'community'`);
    await q.query(
      `INSERT INTO "group_chats" ("kind", "group_id", "is_enabled", "teacher_only", "slow_mode_sec", "students_media")
       VALUES ('community', NULL, true, true, 30, false)
       ON CONFLICT DO NOTHING`,
    );
    await q.query(`ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "attachment" jsonb NULL`);
    await q.query(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "context_ref" jsonb NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "support_messages" DROP COLUMN IF EXISTS "context_ref"`);
    await q.query(`ALTER TABLE "chat_messages" DROP COLUMN IF EXISTS "attachment"`);
    await q.query(`DELETE FROM "group_chats" WHERE "kind" = 'community'`);
    await q.query(`DROP INDEX IF EXISTS "UQ_group_chats_community"`);
    await q.query(`ALTER TABLE "group_chats" ALTER COLUMN "group_id" SET NOT NULL`);
    await q.query(`ALTER TABLE "group_chats" DROP COLUMN IF EXISTS "students_media"`);
    await q.query(`ALTER TABLE "group_chats" DROP COLUMN IF EXISTS "slow_mode_sec"`);
    await q.query(`ALTER TABLE "group_chats" DROP COLUMN IF EXISTS "kind"`);
  }
}
