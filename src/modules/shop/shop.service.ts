import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SHOP_ITEMS, shopItem } from './shop.catalog';

export interface ShopOverview {
  /** Sarflash mumkin bo'lgan coin (xp_total − coins_spent, 0 dan past emas) */
  balance: number;
  /** Sotib olingan tovar kodlari (katalogdan olib tashlanganlari ham) */
  owned: string[];
  items: {
    code: string;
    kind: string;
    title: string;
    description: string;
    price: number;
    owned: boolean;
    /** «Tez kunda» — qulf, sotib bo'lmaydi */
    comingSoon: boolean;
  }[];
}

/**
 * DO'KON (2026-12-12). Qarang `shop.catalog.ts`, `shop-purchase.entity.ts`.
 *
 * Coin `xp_transactions` ga yozilmaydi va `xp_total` kamaymaydi — daraja, haftalik
 * reyting va yutuqlar sotib olishdan zarar ko'rmaydi. Sarflangani `coins_spent` da.
 * `coins_spent` entity'da YO'Q (XpService eski nusxani `save()` qilib uni ezib yubormasin) —
 * faqat shu servis xom SQL bilan o'qiydi/yozadi.
 */
@Injectable()
export class ShopService {
  constructor(private readonly ds: DataSource) {}

  async overview(userId: string): Promise<ShopOverview> {
    const [g] = await this.ds.query(
      `SELECT xp_total, coins_spent FROM user_gamification WHERE user_id = $1`,
      [userId],
    );
    const rows: { item_code: string }[] = await this.ds.query(
      `SELECT item_code FROM shop_purchases WHERE user_id = $1`,
      [userId],
    );
    const owned = rows.map((r) => r.item_code);
    const ownedSet = new Set(owned);
    return {
      balance: g ? Math.max(0, Number(g.xp_total) - Number(g.coins_spent)) : 0,
      owned,
      items: SHOP_ITEMS.filter((i) => i.active)
        .sort((a, b) => a.order - b.order)
        .map((i) => ({
          code: i.code,
          kind: i.kind,
          title: i.title,
          description: i.description,
          price: i.price,
          owned: ownedSet.has(i.code),
          comingSoon: !!i.comingSoon,
        })),
    };
  }

  /**
   * Sotib olish — bitta tranzaksiya: hamyon qatori qulflanadi (FOR UPDATE), shuning uchun
   * ikki marta bosish yoki ikki qurilmadan bir vaqtda so'rov coinni ikki marta yechmaydi.
   * Allaqachon sotib olingan bo'lsa — xato emas, coin yechilmaydi.
   */
  async buy(userId: string, code: string): Promise<{ code: string; balance: number; alreadyOwned: boolean }> {
    const item = shopItem(code);
    if (!item || !item.active) {
      throw new NotFoundException({ code: 'SHOP_ITEM_NOT_FOUND', message: "Bunday tovar yo'q" });
    }
    if (item.comingSoon) {
      throw new BadRequestException({ code: 'SHOP_ITEM_COMING_SOON', message: 'Bu tovar tez kunda sotuvga chiqadi' });
    }
    return this.ds.transaction(async (m) => {
      const [g] = await m.query(
        `SELECT xp_total, coins_spent FROM user_gamification WHERE user_id = $1 FOR UPDATE`,
        [userId],
      );
      const balance = g ? Math.max(0, Number(g.xp_total) - Number(g.coins_spent)) : 0;

      const [have] = await m.query(
        `SELECT 1 FROM shop_purchases WHERE user_id = $1 AND item_code = $2`,
        [userId, item.code],
      );
      if (have) return { code: item.code, balance, alreadyOwned: true };

      if (!g || balance < item.price) {
        throw new BadRequestException({
          code: 'NOT_ENOUGH_COINS',
          message: `Coin yetmaydi: ${item.price} kerak, sizda ${balance}`,
          need: item.price - balance,
        });
      }

      await m.query(
        `INSERT INTO shop_purchases (user_id, item_code, price) VALUES ($1, $2, $3)`,
        [userId, item.code, item.price],
      );
      await m.query(
        `UPDATE user_gamification SET coins_spent = coins_spent + $2 WHERE user_id = $1`,
        [userId, item.price],
      );
      return { code: item.code, balance: balance - item.price, alreadyOwned: false };
    });
  }

  /**
   * Reyting kartasidagi vitrina effekti (2026-12-12). Ilova Mavzular'da effekt tanlanganda chaqiradi.
   * `code` — `effect:<id>`, faqat SOTIB OLINGAN effekt; `null` — vitrinadan olib tashlash
   * (Avtomatik / O'chiq). Bepul mavsumiy effekt vitrinaga chiqmaydi.
   */
  async setShowcase(userId: string, code: string | null): Promise<{ code: string | null }> {
    if (code) {
      const item = shopItem(code);
      if (!item || item.kind !== 'effect') {
        throw new NotFoundException({ code: 'SHOP_ITEM_NOT_FOUND', message: "Bunday effekt yo'q" });
      }
      const [have] = await this.ds.query(
        `SELECT 1 FROM shop_purchases WHERE user_id = $1 AND item_code = $2`,
        [userId, item.code],
      );
      if (!have) {
        throw new BadRequestException({ code: 'NOT_OWNED', message: 'Bu effekt sotib olinmagan' });
      }
    }
    await this.ds.query(`UPDATE user_gamification SET showcase_effect = $2 WHERE user_id = $1`, [
      userId,
      code,
    ]);
    return { code };
  }
}
