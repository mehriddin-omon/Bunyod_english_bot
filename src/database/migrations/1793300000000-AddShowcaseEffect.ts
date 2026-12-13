import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-12-12) REYTING VITRINASI — o'quvchi kartasida ko'rinadigan faol effekt.
 * `user_gamification.showcase_effect` — do'konda SOTIB OLINGAN va Mavzular'da qo'lda tanlangan
 * effekt kodi (`effect:snow` …). NULL — ko'rsatilmaydi (Avtomatik / O'chiq / sotib olinmagan).
 * Faqat ShopService.setShowcase yozadi (egalik tekshiriladi). Idempotent.
 */
export class AddShowcaseEffect1793300000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "user_gamification" ADD COLUMN IF NOT EXISTS "showcase_effect" varchar(64) NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "user_gamification" DROP COLUMN IF EXISTS "showcase_effect"`);
  }
}
