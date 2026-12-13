import { Column, Entity, ManyToOne, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import { User } from './user.entity';

/**
 * YUTUQLAR (2026-12-12, v2): har qator = bitta seriyaning bitta darajasi
 * (masalan `olov_2` = «Olov · Kumush», 7 kun). Katalog kodda turadi
 * (`modules/achievements/achievements.catalog.ts`) va server ishga tushganda
 * shu jadvalga sinxronlanadi — qo'lda qator qo'shilmaydi.
 * `series_code` NULL bo'lgan qatorlar — eski (v1) seed yozuvlari, hisobga olinmaydi.
 */
@Entity({ name: 'achievements' })
export class Achievement extends BaseEntity {
  @Column({ type: 'varchar', name: 'code', unique: true })
  code: string;

  @Column({ type: 'varchar', name: 'series_code', nullable: true })
  seriesCode: string | null;

  /** Daraja 1–6 (matnda «N-daraja»; metall nomlari ishlatilmaydi — Mehriddin, 2026-12-12) */
  @Column({ type: 'int', name: 'tier', default: 1 })
  tier: number;

  @Column({ type: 'varchar', name: 'category', nullable: true })
  category: string | null;

  @Column({ type: 'varchar', name: 'title' })
  title: string;

  @Column({ type: 'text', name: 'description', nullable: true })
  description: string;

  /** Ikonka kaliti (ilovadagi medal ikonkasi): flame, book, flag… */
  @Column({ type: 'varchar', name: 'icon', nullable: true })
  icon: string;

  /** Daraja ochilganda beriladigan coin (XpSource.achievement) */
  @Column({ type: 'int', name: 'coin_reward', default: 0 })
  coinReward: number;

  /** Metrika nomi (AchievementCondition) */
  @Column({ type: 'varchar', name: 'condition_type' })
  conditionType: string;

  @Column({ type: 'int', name: 'condition_value' })
  conditionValue: number;

  @Column({ type: 'boolean', name: 'is_secret', default: false })
  isSecret: boolean;

  @Column({ type: 'boolean', name: 'certificate', default: false })
  certificate: boolean;

  @Column({ type: 'boolean', name: 'is_active', default: true })
  isActive: boolean;

  @Column({ type: 'int', name: 'sort_order', default: 0 })
  sortOrder: number;
}

@Entity({ name: 'user_achievements' })
@Index(['userId', 'achievementId'], { unique: true })
export class UserAchievement extends BaseEntity {
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  user: User;

  @Column({ type: 'uuid', name: 'achievement_id' })
  achievementId: string;

  @ManyToOne(() => Achievement, { onDelete: 'CASCADE' })
  achievement: Achievement;

  @Column({ type: 'timestamptz', name: 'earned_at', default: () => 'NOW()' })
  earnedAt: Date;

  /** «Yangi yutuq» oynasi ko'rsatilgan payt. NULL — hali ko'rsatilmagan */
  @Column({ type: 'timestamptz', name: 'seen_at', nullable: true })
  seenAt: Date | null;

  /** Haqiqatda berilgan coin (orqaga qarab berilganda 0) */
  @Column({ type: 'int', name: 'coin_awarded', default: 0 })
  coinAwarded: number;

  /** Ishga tushirishdan oldingi natijalar uchun jim berilgan (coinsiz, push'siz) */
  @Column({ type: 'boolean', name: 'backfilled', default: false })
  backfilled: boolean;
}
