import { Column, Entity, ManyToOne, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import { User } from './user.entity';
import { League, XpSource, SkillType, CefrLevel } from 'src/common/utils/enum';

@Entity({ name: 'user_gamification' })
export class UserGamification extends BaseEntity {
  @Column({ type: 'uuid', name: 'user_id', unique: true })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  user: User;

  @Column({ type: 'int', name: 'level', default: 1 })
  level: number;

  @Column({ type: 'int', name: 'xp_total', default: 0 })
  xpTotal: number;

  @Column({ type: 'int', name: 'xp_weekly', default: 0 })
  xpWeekly: number;

  @Column({ type: 'varchar', name: 'league', enum: League, default: League.bronze })
  league: League;

  @Column({ type: 'int', name: 'streak_current', default: 0 })
  streakCurrent: number;

  @Column({ type: 'int', name: 'streak_max', default: 0 })
  streakMax: number;

  @Column({ type: 'date', name: 'last_activity_date', nullable: true })
  lastActivityDate: string;

  @Column({ type: 'int', name: 'rank_weekly', nullable: true })
  rankWeekly: number;

  @Column({ type: 'int', name: 'previous_week_xp', default: 0 })
  previousWeekXp: number;

  @Column({ type: 'int', name: 'previous_rank_weekly', nullable: true })
  previousRankWeekly: number;

  @Column({ type: 'timestamptz', name: 'week_snapshot_at', nullable: true })
  weekSnapshotAt: Date | null;

  /**
   * Yutuqlar birinchi marta baholangan payt (2026-12-12). NULL — yutuqlar ishga
   * tushishidan oldingi o'quvchi: birinchi baholash jim (coinsiz) o'tadi.
   * Faqat AchievementsService yozadi — entity orqali o'qilmaydi/yozilmaydi
   * (aks holda eski nusxa `save()` qilinganda qiymat qaytib NULL bo'lardi).
   */
  @Column({ type: 'timestamptz', name: 'achievements_synced_at', nullable: true, default: () => 'now()', select: false, insert: false, update: false })
  achievementsSyncedAt?: Date | null;

  /**
   * Do'konda sarflangan coin yig'indisi (2026-12-12). Hamyon = xp_total − coins_spent.
   * Faqat ShopService xom SQL bilan yozadi — entity orqali o'qilmaydi/yozilmaydi
   * (XpService eski nusxani `save()` qilganda qiymat ezilib ketmasin).
   */
  @Column({ type: 'int', name: 'coins_spent', default: 0, select: false, insert: false, update: false })
  coinsSpent?: number;

  /**
   * Reyting kartasida ko'rinadigan faol effekt (2026-12-12), masalan `effect:snow`.
   * Faqat ShopService.setShowcase xom SQL bilan yozadi (sotib olingani tekshiriladi).
   */
  @Column({ type: 'varchar', length: 64, name: 'showcase_effect', nullable: true, select: false, insert: false, update: false })
  showcaseEffect?: string | null;
}

@Entity({ name: 'xp_transactions' })
@Index(['userId', 'createdAt'])
export class XpTransaction extends BaseEntity {
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  user: User;

  @Column({ type: 'int', name: 'amount' })
  amount: number;

  @Column({ type: 'varchar', name: 'source', enum: XpSource })
  source: XpSource;

  @Column({ type: 'uuid', name: 'reference_id', nullable: true })
  referenceId: string;

  /**
   * XP manbasining MATNLI identifikatori — "bu mukofot allaqachon berilganmi"
   * degan savolga shu ustun javob beradi.
   *
   * `reference_id` uuid bo'lgani uchun statik mashq kalitini ("lesson1:grammar:ex1")
   * u yerga sig'dirib bo'lmaydi. Bazada `(user_id, source, reference_key)` bo'yicha
   * QISMAN UNIQUE indeks turadi (reference_key IS NOT NULL bo'lganda) — ya'ni bir
   * manba uchun XP faqat BIR MARTA yoziladi. Offline navbat bir natijani ikki
   * marta yuborsa ham, dars ikki marta yakunlansa ham ikkinchi yozuv INSERT
   * bosqichida jim tashlab yuboriladi (ON CONFLICT DO NOTHING).
   *
   * Namunalar:  "lesson1:grammar:ex1"  ·  "lesson:<uuid>"  ·  "vocab:<pairId>"
   */
  @Column({ type: 'varchar', length: 160, name: 'reference_key', nullable: true })
  referenceKey: string | null;
}

@Entity({ name: 'user_skills' })
@Index(['userId', 'skill'], { unique: true })
export class UserSkill extends BaseEntity {
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  user: User;

  @Column({ type: 'varchar', name: 'skill', enum: SkillType })
  skill: SkillType;

  @Column({ type: 'varchar', name: 'cefr_level', enum: CefrLevel, default: CefrLevel.A1 })
  cefrLevel: CefrLevel;

  @Column({ type: 'int', name: 'score', default: 0 })
  score: number;

  @Column({ type: 'int', name: 'words_count', nullable: true, comment: 'Faqat vocabulary skill uchun' })
  wordsCount: number;
}

/**
 * REYTING — HAFTA YAKUNI (2026-10).
 *
 * Har guruhning o'tgan haftasi BIR MARTA "yopiladi" (lazy: guruhdan kimdir
 * reytingni yoki hafta natijasini so'raganda): o'rinlar shu jadvalga yoziladi,
 * top 3 (coini > 0) bir liga yuqoriga chiqadi. Tushish yo'q («Iliq o'sish»).
 *
 * Haftalik coin `xp_transactions` dan (Toshkent vaqti, dushanba 00:00) hisoblanadi —
 * `user_gamification.xp_weekly` haftada nollanmaydi, unga tayanilmaydi.
 * `rank` keyingi haftada "▲/▼ o'rin o'zgarishi" uchun ham ishlatiladi.
 */
@Entity({ name: 'rating_week_results' })
@Index('IDX_rating_week_results_user_week', ['userId', 'weekStart'], { unique: true })
@Index('IDX_rating_week_results_group_week', ['groupId', 'weekStart'])
export class RatingWeekResult extends BaseEntity {
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  user: User;

  @Column({ type: 'uuid', name: 'group_id' })
  groupId: string;

  /** Hafta boshlangan dushanba (Toshkent sanasi) */
  @Column({ type: 'date', name: 'week_start' })
  weekStart: string;

  @Column({ type: 'int', name: 'rank' })
  rank: number;

  @Column({ type: 'int', name: 'total' })
  total: number;

  @Column({ type: 'int', name: 'coins' })
  coins: number;

  @Column({ type: 'varchar', name: 'league_before', enum: League })
  leagueBefore: League;

  @Column({ type: 'varchar', name: 'league_after', enum: League })
  leagueAfter: League;

  @Column({ type: 'boolean', name: 'promoted', default: false })
  promoted: boolean;

  /** Talaba "Hafta yakuni" oynasini ko'rgan vaqt — null bo'lsa oyna chiqadi */
  @Column({ type: 'timestamptz', name: 'seen_at', nullable: true })
  seenAt: Date | null;
}
