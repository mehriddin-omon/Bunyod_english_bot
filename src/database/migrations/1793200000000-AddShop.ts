import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-12) DO'KON — coin evaziga effekt/orqa fon sotib olish.
 * 1. `shop_purchases` — xaridlar (`shop-purchase.entity.ts`), (user_id, item_code) UNIQUE.
 * 2. `user_gamification.coins_spent` — sarflangan coin yig'indisi. Hamyon = xp_total − coins_spent.
 *    `xp_total` (topilgan coin) o'zgarmaydi: daraja, reyting va yutuqlar sotib olishdan tushmaydi.
 * Idempotent (IF NOT EXISTS).
 */
export class AddShop1793200000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "shop_purchases" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "item_code" varchar(64) NOT NULL,
        "price" int NOT NULL,
        CONSTRAINT "PK_shop_purchases_id" PRIMARY KEY ("id")
      )
    `);
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_shop_purchases_user_item" ON "shop_purchases" ("user_id", "item_code")`,
    );
    await q.query(
      `ALTER TABLE "user_gamification" ADD COLUMN IF NOT EXISTS "coins_spent" int NOT NULL DEFAULT 0`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "user_gamification" DROP COLUMN IF EXISTS "coins_spent"`);
    await q.query(`DROP TABLE IF EXISTS "shop_purchases"`);
  }
}
