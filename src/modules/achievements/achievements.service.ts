import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import {
  Achievement,
  UserAchievement,
} from 'src/common/core/entitys/achievement.entity';
import {
  AchievementCondition,
  NotificationType,
  XpSource,
} from 'src/common/utils/enum';
import { XpService } from '../gamification/xp.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  ACHIEVEMENT_SERIES,
  AchievementSeries,
  CATEGORY_TITLES,
  TIER_NAMES,
  tierCode,
} from './achievements.catalog';

type Metrics = Record<AchievementCondition, number>;

/** Bir foydalanuvchi uchun qayta baholash oralig'i (GET so'rovlarda) */
const EVAL_THROTTLE_MS = 60 * 1000;
/** Coin tushgandan keyin baholashni kechiktirish (bir darsdagi o'nlab javob — bitta baholash) */
const DEBOUNCE_MS = 5 * 1000;

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];

/**
 * YUTUQLAR (2026-12-12).
 *
 * Progress alohida hisoblagichda saqlanmaydi — har baholashda mavjud jadvallardan
 * BITTA so'rov bilan olinadi (`loadMetrics`). Baholash qachon ishlaydi:
 *  1. XpService coin yozganda yoki faollik belgilanganda (5 s debounce);
 *  2. ilova `/achievements/my` yoki `/achievements/unseen` so'raganda (60 s throttle) —
 *     liga va hafta natijalari shu yo'l bilan ham ushlanadi;
 *  3. har soatda oxirgi 2 soatda faol bo'lgan o'quvchilar (zaxira).
 *
 * ORQAGA QARAB BERISH: `user_gamification.achievements_synced_at` NULL bo'lsa
 * (yutuqlar ishga tushishidan oldingi o'quvchi) birinchi baholash JIM o'tadi:
 * coin yo'q, push yo'q, modal yo'q (`seen_at` darhol qo'yiladi).
 */
@Injectable()
export class AchievementsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AchievementsService.name);
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly lastEval = new Map<string, number>();
  private readonly running = new Map<string, Promise<void>>();
  private hourly: NodeJS.Timeout | null = null;
  private catalogReady: Promise<void> | null = null;

  constructor(
    @InjectRepository(Achievement)
    private readonly achievementRepo: Repository<Achievement>,
    @InjectRepository(UserAchievement)
    private readonly userAchievementRepo: Repository<UserAchievement>,
    private readonly dataSource: DataSource,
    private readonly xp: XpService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.catalogReady = this.syncCatalog().catch((e) => {
      this.logger.error(
        `Yutuqlar katalogi sinxronlanmadi: ${(e as Error).message}`,
      );
    });
    this.xp.onActivity((userId, source) => {
      if (source === XpSource.achievement) return;
      this.schedule(userId);
    });
    // Ishga tushgach: eski o'quvchilarga jim (orqaga qarab) berish, keyin har soat zaxira
    setTimeout(() => void this.backfillAll(), 30 * 1000).unref?.();
    this.hourly = setInterval(() => void this.sweepRecent(), 60 * 60 * 1000);
    this.hourly.unref?.();
  }

  onModuleDestroy() {
    if (this.hourly) clearInterval(this.hourly);
    for (const t of this.timers.values()) clearTimeout(t);
  }

  // ─── Katalog ────────────────────────────────────────────────────────────

  private async syncCatalog(): Promise<void> {
    const codes: string[] = [];
    let order = 0;
    for (const s of ACHIEVEMENT_SERIES) {
      for (let i = 0; i < s.tiers.length; i++) {
        const tier = i + 1;
        const tt = s.tiers[i];
        const code = tierCode(s.code, tier);
        codes.push(code);
        await this.dataSource.query(
          `INSERT INTO achievements
             (code, series_code, tier, category, title, description, icon, coin_reward,
              condition_type, condition_value, is_secret, certificate, is_active, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true,$13)
           ON CONFLICT (code) DO UPDATE SET
             series_code = EXCLUDED.series_code, tier = EXCLUDED.tier, category = EXCLUDED.category,
             title = EXCLUDED.title, description = EXCLUDED.description, icon = EXCLUDED.icon,
             coin_reward = EXCLUDED.coin_reward, condition_type = EXCLUDED.condition_type,
             condition_value = EXCLUDED.condition_value, is_secret = EXCLUDED.is_secret,
             certificate = EXCLUDED.certificate, is_active = true, sort_order = EXCLUDED.sort_order,
             updated_at = now()`,
          [
            code,
            s.code,
            tier,
            s.category,
            s.title,
            tt.label,
            s.icon,
            tt.coin,
            s.metric,
            tt.value,
            !!s.secret,
            !!tt.certificate,
            order++,
          ],
        );
      }
    }
    // Katalogdan chiqarilgan darajalar o'chirilmaydi (olinganlari saqlanadi) — faqat nofaol
    await this.dataSource.query(
      `UPDATE achievements SET is_active = false
        WHERE (series_code IS NULL OR NOT (code = ANY($1::varchar[]))) AND is_active = true`,
      [codes],
    );
    this.logger.log(`Yutuqlar katalogi: ${codes.length} ta daraja`);
  }

  private async activeCatalog(): Promise<Achievement[]> {
    if (this.catalogReady) await this.catalogReady;
    return this.achievementRepo.find({
      where: { isActive: true },
      order: { sortOrder: 'ASC' },
    });
  }

  // ─── Baholash ───────────────────────────────────────────────────────────

  /** Coin/faollikdan keyin — debounce bilan */
  schedule(userId: string) {
    const prev = this.timers.get(userId);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => {
      this.timers.delete(userId);
      void this.evaluate(userId).catch((e) =>
        this.logger.warn(
          `Yutuq baholanmadi (${userId}): ${(e as Error).message}`,
        ),
      );
    }, DEBOUNCE_MS);
    timer.unref?.();
    this.timers.set(userId, timer);
  }

  /** GET so'rovlardan — 60 s ichida qayta baholanmaydi */
  private async evaluateThrottled(userId: string) {
    const last = this.lastEval.get(userId) ?? 0;
    if (Date.now() - last < EVAL_THROTTLE_MS) return;
    try {
      await this.evaluate(userId);
    } catch (e) {
      this.logger.warn(
        `Yutuq baholanmadi (${userId}): ${(e as Error).message}`,
      );
    }
  }

  /** Bir foydalanuvchi uchun bir vaqtda faqat bitta baholash */
  evaluate(userId: string): Promise<void> {
    const cur = this.running.get(userId);
    if (cur) return cur;
    const p = this.doEvaluate(userId).finally(() =>
      this.running.delete(userId),
    );
    this.running.set(userId, p);
    return p;
  }

  private async doEvaluate(userId: string): Promise<void> {
    this.lastEval.set(userId, Date.now());
    const [user] = await this.dataSource.query(
      `SELECT u.role, g.id AS gid, g.achievements_synced_at
         FROM users u LEFT JOIN user_gamification g ON g.user_id = u.id
        WHERE u.id = $1`,
      [userId],
    );
    if (!user || user.role !== 'student') return;
    // Gamifikatsiya qatori bor-u, hali sinxronlanmagan — eski o'quvchi: jim beriladi
    const silent = !!user.gid && !user.achievements_synced_at;

    const [catalog, metrics, earnedRows] = await Promise.all([
      this.activeCatalog(),
      this.loadMetrics(userId),
      this.userAchievementRepo.find({
        where: { userId },
        select: ['achievementId'],
      }),
    ]);
    const earned = new Set(earnedRows.map((r) => r.achievementId));

    const fresh = catalog.filter(
      (a) =>
        !earned.has(a.id) &&
        (metrics[a.conditionType as AchievementCondition] ?? 0) >=
          a.conditionValue,
    );

    const awarded: Achievement[] = [];
    for (const a of fresh) {
      const res: { id: string }[] = await this.dataSource.query(
        `INSERT INTO user_achievements (user_id, achievement_id, earned_at, seen_at, coin_awarded, backfilled)
         VALUES ($1, $2, now(), ${silent ? 'now()' : 'NULL'}, 0, $3)
         ON CONFLICT (user_id, achievement_id) DO NOTHING
         RETURNING id`,
        [userId, a.id, silent],
      );
      if (!res.length) continue;
      if (!silent && a.coinReward > 0) {
        const got = await this.xp.award({
          userId,
          amount: a.coinReward,
          source: XpSource.achievement,
          referenceId: a.id,
          referenceKey: `ach:${a.code}`,
        });
        if (got > 0) {
          await this.dataSource.query(
            `UPDATE user_achievements SET coin_awarded = $3 WHERE user_id = $1 AND achievement_id = $2`,
            [userId, a.id, got],
          );
        }
      }
      awarded.push(a);
    }

    if (user.gid && !user.achievements_synced_at) {
      await this.dataSource.query(
        `UPDATE user_gamification SET achievements_synced_at = now() WHERE id = $1`,
        [user.gid],
      );
    }

    if (!silent && awarded.length) await this.pushAwarded(userId, awarded);
  }

  private async pushAwarded(userId: string, list: Achievement[]) {
    const top = [...list].sort(
      (a, b) => b.coinReward - a.coinReward || b.tier - a.tier,
    )[0];
    const coins = list.reduce((s, a) => s + a.coinReward, 0);
    const title =
      list.length === 1
        ? `Yangi yutuq: ${top.title} · ${TIER_NAMES[top.tier] ?? ''}`.trim()
        : `${list.length} ta yangi yutuq!`;
    const body = `${list.length === 1 ? top.description : list.map((a) => a.title).join(', ')}${coins > 0 ? ` · +${coins} coin` : ''}`;
    try {
      await this.notifications.notify([userId], {
        type: NotificationType.achievement,
        title,
        body,
        referenceId: top.id,
        referenceType: 'achievement',
        channel: 'default',
      });
    } catch (e) {
      this.logger.warn(
        `Yutuq bildirishnomasi yuborilmadi: ${(e as Error).message}`,
      );
    }
  }

  /** Hamma metrika BITTA so'rovda (har biri indeksli user_id bo'yicha) */
  private async loadMetrics(userId: string): Promise<Metrics> {
    const studyTx = `source IN ('lesson_complete','exercise_complete','vocabulary_test','speaking','writing','mangu')`;
    const hourExpr = `EXTRACT(HOUR FROM (created_at AT TIME ZONE 'Asia/Tashkent'))`;
    const [r] = await this.dataSource.query(
      `SELECT
         (SELECT COUNT(*) FROM lesson_progress WHERE user_id = $1 AND status = 'completed')::int AS lessons,
         (SELECT COUNT(*) FROM units un
           WHERE EXISTS (SELECT 1 FROM lessons l WHERE l.unit_id = un.id AND l.status = 'published')
             AND NOT EXISTS (
               SELECT 1 FROM lessons l
                WHERE l.unit_id = un.id AND l.status = 'published'
                  AND NOT EXISTS (SELECT 1 FROM lesson_progress lp
                                   WHERE lp.lesson_id = l.id AND lp.user_id = $1 AND lp.status = 'completed')))::int AS units,
         COALESCE(g.streak_max, 0)::int AS streak_max,
         COALESCE(g.streak_current, 0)::int AS streak_current,
         COALESCE(g.xp_total, 0)::int AS coins_total,
         COALESCE(g.league, 'bronze') AS league,
         (SELECT COUNT(*) FROM user_vocabulary_progress WHERE user_id = $1 AND status = 'mastered')::int AS vocabulary,
         (SELECT COUNT(*) FROM vocabulary_coin_tests
           WHERE user_id = $1 AND status = 'completed' AND attempt_number = 1
             AND total_words > 0 AND correct_count >= total_words)::int AS coin_test_perfect,
         ((SELECT COUNT(*) FROM exercise_results WHERE user_id = $1 AND attempt_number = 1 AND percent >= 100)
          + (SELECT COUNT(*) FROM template_attempts WHERE user_id = $1 AND attempt_number = 1 AND percent >= 100))::int AS perfect_exercise,
         (SELECT COUNT(*) FROM speaking_submissions WHERE user_id = $1 AND status = 'graded' AND coins > 0)::int AS speaking,
         (SELECT COUNT(*) FROM writing_submissions WHERE user_id = $1 AND status = 'graded' AND coins > 0)::int AS writing,
         (SELECT COUNT(*) FROM rating_week_results WHERE user_id = $1 AND rank = 1 AND coins > 0)::int AS week_winner,
         (SELECT COUNT(*) FROM mangu_matches WHERE winner_id = $1)::int AS mangu_wins,
         (SELECT COALESCE(SUM(like_count), 0) FROM vocabulary_comments WHERE user_id = $1 AND status = 'active')::int AS likes,
         (SELECT COUNT(*) FROM xp_transactions WHERE user_id = $1 AND ${studyTx}
             AND ${hourExpr} BETWEEN 4 AND 6)::int AS early_bird,
         (SELECT COUNT(*) FROM xp_transactions WHERE user_id = $1 AND ${studyTx}
             AND (${hourExpr} >= 23 OR ${hourExpr} < 3))::int AS night_owl,
         (SELECT COUNT(*) FROM (
             SELECT d - LAG(d) OVER (ORDER BY d) AS gap FROM (
               SELECT DISTINCT (created_at AT TIME ZONE 'Asia/Tashkent')::date AS d
                 FROM xp_transactions WHERE user_id = $1 AND ${studyTx}) days) gaps
           WHERE gap > 14)::int AS comeback
       FROM (SELECT 1) one
       LEFT JOIN user_gamification g ON g.user_id = $1`,
      [userId],
    );
    const leagueIdx: Record<string, number> = {
      bronze: 0,
      silver: 1,
      gold: 2,
      platinum: 3,
      diamond: 4,
    };
    return {
      [AchievementCondition.lessons]: Number(r?.lessons ?? 0),
      [AchievementCondition.units]: Number(r?.units ?? 0),
      [AchievementCondition.streak]: Math.max(
        Number(r?.streak_max ?? 0),
        Number(r?.streak_current ?? 0),
      ),
      [AchievementCondition.vocabulary]: Number(r?.vocabulary ?? 0),
      [AchievementCondition.coin_test_perfect]: Number(
        r?.coin_test_perfect ?? 0,
      ),
      [AchievementCondition.perfect_exercise]: Number(r?.perfect_exercise ?? 0),
      [AchievementCondition.speaking]: Number(r?.speaking ?? 0),
      [AchievementCondition.writing]: Number(r?.writing ?? 0),
      [AchievementCondition.league]: leagueIdx[r?.league ?? 'bronze'] ?? 0,
      [AchievementCondition.week_winner]: Number(r?.week_winner ?? 0),
      [AchievementCondition.mangu_wins]: Number(r?.mangu_wins ?? 0),
      [AchievementCondition.likes]: Number(r?.likes ?? 0),
      [AchievementCondition.coins_total]: Number(r?.coins_total ?? 0),
      [AchievementCondition.early_bird]: Number(r?.early_bird ?? 0),
      [AchievementCondition.night_owl]: Number(r?.night_owl ?? 0),
      [AchievementCondition.comeback]: Number(r?.comeback ?? 0),
    };
  }

  // ─── Fon ishlari ────────────────────────────────────────────────────────

  /** Ishga tushgach bir marta: hali sinxronlanmagan o'quvchilar (jim) */
  private async backfillAll() {
    try {
      const rows: { user_id: string }[] = await this.dataSource.query(
        `SELECT g.user_id FROM user_gamification g JOIN users u ON u.id = g.user_id
          WHERE g.achievements_synced_at IS NULL AND u.role = 'student'`,
      );
      for (const r of rows) {
        await this.evaluate(r.user_id).catch(() => undefined);
      }
      if (rows.length)
        this.logger.log(
          `Yutuqlar orqaga qarab berildi: ${rows.length} o'quvchi`,
        );
    } catch (e) {
      this.logger.warn(`Yutuqlar backfill: ${(e as Error).message}`);
    }
  }

  /** Har soat: oxirgi 2 soatda faol bo'lganlar (debounce o'tkazib yuborganlar uchun zaxira) */
  private async sweepRecent() {
    try {
      const rows: { user_id: string }[] = await this.dataSource.query(
        `SELECT DISTINCT x.user_id FROM xp_transactions x
          WHERE x.created_at >= now() - interval '2 hours' AND x.source <> 'achievement'
         UNION
         SELECT DISTINCT r.user_id FROM rating_week_results r WHERE r.created_at >= now() - interval '2 hours'`,
      );
      for (const r of rows)
        await this.evaluate(r.user_id).catch(() => undefined);
    } catch (e) {
      this.logger.warn(`Yutuqlar sweep: ${(e as Error).message}`);
    }
  }

  // ─── O'qish (API) ───────────────────────────────────────────────────────

  /** GET /achievements/my (va teacher uchun /achievements/users/:id) */
  async getOverview(
    userId: string,
    opts: { evaluate: boolean; summaryOnly?: boolean },
  ) {
    if (opts.evaluate) await this.evaluateThrottled(userId);
    const [catalog, metrics, earnedRows] = await Promise.all([
      this.activeCatalog(),
      this.loadMetrics(userId),
      this.userAchievementRepo.find({ where: { userId } }),
    ]);
    const earnedById = new Map(earnedRows.map((r) => [r.achievementId, r]));

    const series = ACHIEVEMENT_SERIES.map((s) =>
      this.seriesView(s, catalog, earnedById, metrics),
    ).filter((s): s is NonNullable<typeof s> => !!s);

    const tiersTotal = catalog.filter(
      (a) => a.seriesCode && !a.isSecret,
    ).length;
    const earnedList = catalog.filter((a) => earnedById.has(a.id));
    const coins = earnedRows.reduce((sum, r) => sum + (r.coinAwarded ?? 0), 0);
    const recent = earnedList
      .map((a) => ({ a, at: earnedById.get(a.id)!.earnedAt }))
      .sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime())
      .slice(0, 3)
      .map(({ a, at }) => ({
        code: a.code,
        seriesCode: a.seriesCode,
        title: a.title,
        tier: a.tier,
        icon: a.icon,
        earnedAt: at,
      }));

    // Keyingi eng yaqin maqsad: ochiq seriyalar ichida foizi eng yuqori
    const next = series
      .filter((s) => !s.secret && s.next)
      .map((s) => ({
        s,
        pct: s.next!.value > 0 ? Math.min(1, s.progress / s.next!.value) : 0,
      }))
      .sort((a, b) => b.pct - a.pct)[0];

    const summary = {
      earned: earnedList.length,
      total: tiersTotal + earnedList.filter((a) => a.isSecret).length,
      coins,
      recent,
      next: next
        ? {
            seriesCode: next.s.code,
            title: next.s.title,
            icon: next.s.icon,
            tier: next.s.next!.tier,
            label: next.s.next!.label,
            value: next.s.next!.value,
            progress: next.s.progress,
            coin: next.s.next!.coin,
          }
        : null,
    };
    if (opts.summaryOnly) return { summary };
    return {
      summary,
      categories: Object.entries(CATEGORY_TITLES).map(([code, title]) => ({
        code,
        title,
      })),
      series,
    };
  }

  private seriesView(
    s: AchievementSeries,
    catalog: Achievement[],
    earnedById: Map<string, UserAchievement>,
    metrics: Metrics,
  ) {
    const rows = catalog
      .filter((a) => a.seriesCode === s.code)
      .sort((a, b) => a.tier - b.tier);
    if (!rows.length) return null;
    const tiers = rows.map((a) => {
      const e = earnedById.get(a.id);
      return {
        code: a.code,
        tier: a.tier,
        tierName: TIER_NAMES[a.tier] ?? '',
        roman: ROMAN[a.tier] ?? String(a.tier),
        label: a.description,
        value: a.conditionValue,
        coin: a.coinReward,
        certificate: a.certificate,
        earned: !!e,
        earnedAt: e?.earnedAt ?? null,
        coinAwarded: e?.coinAwarded ?? 0,
      };
    });
    const current = tiers
      .filter((x) => x.earned)
      .reduce((m, x) => Math.max(m, x.tier), 0);
    const nextTier = tiers.find((x) => !x.earned) ?? null;
    const hidden = !!s.secret && current === 0;
    return {
      code: s.code,
      category: s.category,
      title: hidden ? 'Sirli yutuq' : s.title,
      description: hidden ? "Shartini topib ko'ring" : s.description,
      icon: hidden ? 'secret' : s.icon,
      secret: !!s.secret,
      hidden,
      progress: hidden ? 0 : (metrics[s.metric] ?? 0),
      currentTier: current,
      tierCount: tiers.length,
      next:
        nextTier && !hidden
          ? {
              tier: nextTier.tier,
              label: nextTier.label,
              value: nextTier.value,
              coin: nextTier.coin,
            }
          : null,
      tiers: hidden ? [] : tiers,
    };
  }

  /** GET /achievements/unseen — «Yangi yutuq» oynasi uchun */
  async getUnseen(userId: string) {
    await this.evaluateThrottled(userId);
    const rows: any[] = await this.dataSource.query(
      `SELECT a.code, a.series_code, a.tier, a.title, a.description, a.icon, a.coin_reward,
              a.certificate, ua.coin_awarded, ua.earned_at
         FROM user_achievements ua JOIN achievements a ON a.id = ua.achievement_id
        WHERE ua.user_id = $1 AND ua.seen_at IS NULL AND a.series_code IS NOT NULL
        ORDER BY ua.earned_at ASC, a.sort_order ASC
        LIMIT 10`,
      [userId],
    );
    return rows.map((r) => {
      const s = ACHIEVEMENT_SERIES.find((x) => x.code === r.series_code);
      const nextTier = s?.tiers[Number(r.tier)];
      return {
        code: r.code,
        seriesCode: r.series_code,
        tier: Number(r.tier),
        tierName: TIER_NAMES[Number(r.tier)] ?? '',
        roman: ROMAN[Number(r.tier)] ?? String(r.tier),
        title: r.title,
        label: r.description,
        icon: r.icon,
        coin: Number(r.coin_awarded ?? 0),
        certificate: !!r.certificate,
        earnedAt: r.earned_at,
        next: nextTier
          ? {
              tier: Number(r.tier) + 1,
              label: nextTier.label,
              coin: nextTier.coin,
            }
          : null,
      };
    });
  }

  /** POST /achievements/seen {codes?} — kodlar berilmasa hammasi */
  async markSeen(userId: string, codes?: string[]) {
    const list = Array.isArray(codes)
      ? codes.filter((c) => typeof c === 'string').slice(0, 100)
      : null;
    const res = await this.dataSource.query(
      `UPDATE user_achievements ua SET seen_at = now()
         FROM achievements a
        WHERE a.id = ua.achievement_id AND ua.user_id = $1 AND ua.seen_at IS NULL
          ${list && list.length ? 'AND a.code = ANY($2::varchar[])' : ''}`,
      list && list.length ? [userId, list] : [userId],
    );
    return { ok: true, updated: Array.isArray(res) ? Number(res[1] ?? 0) : 0 };
  }
}
