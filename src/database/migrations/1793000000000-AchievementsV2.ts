import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-12) YUTUQLAR v2 — seriya + daraja modeli.
 *
 * - `achievements`, `user_achievements` jadvallari bo'lmasa yaratiladi (ilgari faqat
 *   synchronize bilan paydo bo'lgan, migratsiyasi yo'q edi).
 * - `achievements`: series_code, tier, category, coin_reward (xp_reward o'rniga),
 *   is_secret, certificate, is_active, sort_order. Katalogning o'zi kodda —
 *   server ishga tushganda `AchievementsService.syncCatalog` to'ldiradi.
 * - Eski v1 seed qatorlari (series_code NULL) va ularga bog'liq user_achievements o'chiriladi
 *   (prod'da hech kim ularni olmagan: berish mexanizmi yo'q edi).
 * - `user_achievements`: seen_at, coin_awarded, backfilled.
 * - `user_gamification.achievements_synced_at`: MAVJUD qatorlar NULL qoladi (eski o'quvchilar —
 *   yutuqlar jim, coinsiz beriladi), YANGI qatorlar uchun DEFAULT now().
 */
export class AchievementsV21793000000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "achievements" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "code" character varying NOT NULL,
        "title" character varying NOT NULL,
        "description" text,
        "icon" character varying,
        "condition_type" character varying NOT NULL,
        "condition_value" integer NOT NULL,
        CONSTRAINT "PK_achievements_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_achievements_code" UNIQUE ("code")
      )`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS "user_achievements" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "user_id" uuid NOT NULL,
        "achievement_id" uuid NOT NULL,
        "earned_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_user_achievements_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_user_achievements_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_user_achievements_achievement" FOREIGN KEY ("achievement_id") REFERENCES "achievements"("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_user_achievements_user_ach" ON "user_achievements" ("user_id", "achievement_id")`,
    );

    // achievements — yangi ustunlar
    await q.query(
      `ALTER TABLE "achievements" ADD COLUMN IF NOT EXISTS "series_code" character varying NULL`,
    );
    await q.query(
      `ALTER TABLE "achievements" ADD COLUMN IF NOT EXISTS "tier" integer NOT NULL DEFAULT 1`,
    );
    await q.query(
      `ALTER TABLE "achievements" ADD COLUMN IF NOT EXISTS "category" character varying NULL`,
    );
    await q.query(
      `ALTER TABLE "achievements" ADD COLUMN IF NOT EXISTS "coin_reward" integer NOT NULL DEFAULT 0`,
    );
    await q.query(
      `ALTER TABLE "achievements" ADD COLUMN IF NOT EXISTS "is_secret" boolean NOT NULL DEFAULT false`,
    );
    await q.query(
      `ALTER TABLE "achievements" ADD COLUMN IF NOT EXISTS "certificate" boolean NOT NULL DEFAULT false`,
    );
    await q.query(
      `ALTER TABLE "achievements" ADD COLUMN IF NOT EXISTS "is_active" boolean NOT NULL DEFAULT true`,
    );
    await q.query(
      `ALTER TABLE "achievements" ADD COLUMN IF NOT EXISTS "sort_order" integer NOT NULL DEFAULT 0`,
    );
    await q.query(
      `ALTER TABLE "achievements" DROP COLUMN IF EXISTS "xp_reward"`,
    );
    // condition_type eski enum turi bo'lishi mumkin — oddiy varchar ga
    await q.query(
      `ALTER TABLE "achievements" ALTER COLUMN "condition_type" TYPE character varying USING "condition_type"::text`,
    );

    // Eski v1 qatorlari (seed) — hech kimga berilmagan
    await q.query(`DELETE FROM "achievements" WHERE "series_code" IS NULL`);

    // user_achievements — yangi ustunlar
    await q.query(
      `ALTER TABLE "user_achievements" ADD COLUMN IF NOT EXISTS "seen_at" TIMESTAMP WITH TIME ZONE NULL`,
    );
    await q.query(
      `ALTER TABLE "user_achievements" ADD COLUMN IF NOT EXISTS "coin_awarded" integer NOT NULL DEFAULT 0`,
    );
    await q.query(
      `ALTER TABLE "user_achievements" ADD COLUMN IF NOT EXISTS "backfilled" boolean NOT NULL DEFAULT false`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_user_achievements_unseen" ON "user_achievements" ("user_id") WHERE "seen_at" IS NULL`,
    );

    // user_gamification — mavjudlari NULL (jim backfill), yangilari now()
    await q.query(
      `ALTER TABLE "user_gamification" ADD COLUMN IF NOT EXISTS "achievements_synced_at" TIMESTAMP WITH TIME ZONE NULL`,
    );
    await q.query(
      `ALTER TABLE "user_gamification" ALTER COLUMN "achievements_synced_at" SET DEFAULT now()`,
    );

    // Haftalik reyting so'rovlari source bo'yicha filtrlaydi
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_xp_transactions_user_source_created" ON "xp_transactions" ("user_id", "source", "created_at")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DROP INDEX IF EXISTS "IDX_xp_transactions_user_source_created"`,
    );
    await q.query(
      `ALTER TABLE "user_gamification" DROP COLUMN IF EXISTS "achievements_synced_at"`,
    );
    await q.query(`DROP INDEX IF EXISTS "IDX_user_achievements_unseen"`);
    await q.query(
      `ALTER TABLE "user_achievements" DROP COLUMN IF EXISTS "backfilled"`,
    );
    await q.query(
      `ALTER TABLE "user_achievements" DROP COLUMN IF EXISTS "coin_awarded"`,
    );
    await q.query(
      `ALTER TABLE "user_achievements" DROP COLUMN IF EXISTS "seen_at"`,
    );
    await q.query(
      `ALTER TABLE "achievements" ADD COLUMN IF NOT EXISTS "xp_reward" integer NOT NULL DEFAULT 0`,
    );
    for (const c of [
      'sort_order',
      'is_active',
      'certificate',
      'is_secret',
      'coin_reward',
      'category',
      'tier',
      'series_code',
    ]) {
      await q.query(`ALTER TABLE "achievements" DROP COLUMN IF EXISTS "${c}"`);
    }
  }
}
