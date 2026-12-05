import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * O'quvchi statusi (2026-12-04): `users.access_mode` — guest | group | free | independent.
 * Ilgari rejim guruhga bog'langan edi (`group_member_settings.is_free/is_independent`), endi o'quvchining o'zida.
 *
 * Mavjud foydalanuvchilar:
 *  - parolsiz mehmon (`is_guest`) → guest;
 *  - joriy guruhlaridan birida «Mustaqil» → independent, «Erkin» → free, aks holda guruhda → group;
 *  - guruhsiz akkauntlar (hozir ham hamma dars ketma-ket ochiq) → free.
 * Yangi foydalanuvchilar standart holatda guest.
 */
export class AddUserAccessMode1792300000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "users"
        ADD COLUMN IF NOT EXISTS "access_mode" varchar(16) NOT NULL DEFAULT 'guest'
    `);
    await q.query(`
      UPDATE "users" u SET access_mode = CASE
        WHEN u.role <> 'student' THEN 'free'
        WHEN u.is_guest THEN 'guest'
        WHEN EXISTS (SELECT 1 FROM group_member_settings s
                       JOIN group_members gm ON gm.group_id = s.group_id AND gm.user_id = s.user_id
                      WHERE s.user_id = u.id AND s.is_independent) THEN 'independent'
        WHEN EXISTS (SELECT 1 FROM group_member_settings s
                       JOIN group_members gm ON gm.group_id = s.group_id AND gm.user_id = s.user_id
                      WHERE s.user_id = u.id AND s.is_free) THEN 'free'
        WHEN EXISTS (SELECT 1 FROM group_members gm WHERE gm.user_id = u.id) THEN 'group'
        ELSE 'free'
      END
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "access_mode"`);
  }
}
