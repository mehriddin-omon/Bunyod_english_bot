import { Column, Entity, Index, ManyToOne } from 'typeorm';
import { BaseEntity } from './base.entity';
import { User } from './user.entity';

/**
 * DO'KON XARIDI (2026-12-12). Bir o'quvchi bir tovarni BIR MARTA sotib oladi
 * (`user_id, item_code` UNIQUE). Tovarlar ro'yxati kodda: `modules/shop/shop.catalog.ts`.
 *
 * Sarflangan coin `xp_transactions` ga YOZILMAYDI — u «topilgan coin» daftari
 * (daraja, reyting, yutuqlar shundan). Sarflangani `user_gamification.coins_spent`
 * da yig'iladi: hamyon = xp_total − coins_spent.
 */
@Entity({ name: 'shop_purchases' })
@Index('UQ_shop_purchases_user_item', ['userId', 'itemCode'], { unique: true })
export class ShopPurchase extends BaseEntity {
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  user: User;

  @Column({ type: 'varchar', length: 64, name: 'item_code' })
  itemCode: string;

  /** Sotib olingan paytdagi narx */
  @Column({ type: 'int', name: 'price' })
  price: number;
}
