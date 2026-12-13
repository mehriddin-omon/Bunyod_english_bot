import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { LessonProgress } from 'src/common/core/entitys/lesson-progress.entity';
import { Lesson } from 'src/common/core/entitys/lesson.entity';
import { Unit } from 'src/common/core/entitys/unit.entity';
import { UserGamification, XpTransaction } from 'src/common/core/entitys/gamification.entity';
import { DailyTracking } from 'src/common/core/entitys/daily-tracking.entity';
import { UserVocabularyProgress } from 'src/common/core/entitys/user-vocabulary-progress.entity';
import { LessonProgressStatus, LessonStatus } from 'src/common/utils/enum';
import { VocabStatus } from 'src/common/core/entitys/user-vocabulary-progress.entity';
import { VocabularyRelation } from 'src/common/core/entitys/vocabulary-relation.entity';
import { GUEST_LESSON_LIMIT_MESSAGE, LessonGatingService } from 'src/common/services/lesson-gating.service';

@Injectable()
export class HomeService {
  constructor(
    @InjectRepository(LessonProgress)
    private readonly progressRepo: Repository<LessonProgress>,

    @InjectRepository(Lesson)
    private readonly lessonRepo: Repository<Lesson>,

    @InjectRepository(Unit)
    private readonly unitRepo: Repository<Unit>,

    @InjectRepository(UserGamification)
    private readonly gamificationRepo: Repository<UserGamification>,

    @InjectRepository(XpTransaction)
    private readonly xpRepo: Repository<XpTransaction>,

    @InjectRepository(DailyTracking)
    private readonly dailyRepo: Repository<DailyTracking>,

    @InjectRepository(UserVocabularyProgress)
    private readonly vocabProgressRepo: Repository<UserVocabularyProgress>,

    @InjectRepository(VocabularyRelation)
    private readonly vocabRelationRepo: Repository<VocabularyRelation>,

    private readonly lessonGatingService: LessonGatingService,
  ) {}

  /**
   * Bugun (server soatiga ko'ra yarim tundan beri) yig'ilgan coin.
   *
   * Diqqat: `daily_tracking.date` UTC sanasi bilan yoziladi
   * (`toISOString().split('T')[0]`), bu yerda esa ATAYLAB server-lokal yarim
   * tun olinadi. Toshkent UTC+5 — UTC sanasi bilan hisoblansa, tunda
   * (00:00–05:00) ishlagan bola coinini "kechagi" deb ko'rsatardi.
   */
  private async coinsEarnedToday(userId: string) {
    const start = new Date();
    start.setHours(0, 0, 0, 0);

    const row = await this.xpRepo
      .createQueryBuilder('x')
      .select('COALESCE(SUM(x.amount), 0)', 'sum')
      .where('x.user_id = :userId', { userId })
      .andWhere('x.created_at >= :start', { start })
      .getRawOne<{ sum: string }>();

    return Number(row?.sum ?? 0);
  }

  async getStats(userId: string) {
    const [totalLessons, completedRecords, gamification, units, allLessons, coinsToday] =
      await Promise.all([
        this.lessonRepo.count({ where: { status: LessonStatus.published } }),
        this.progressRepo.find({ where: { userId, status: LessonProgressStatus.completed } }),
        this.gamificationRepo.findOne({ where: { userId } }),
        // Bo'lim holati (units.status) hisobga OLINMAYDI: teacher panelda u o'zgartirilmaydi (yangi bo'lim draft bo'lib qoladi),
        // ilova ro'yxati (GET /sections) ham hamma bo'limni ko'rsatadi — ochiqlik faqat dars holatidan (2026-11-30).
        this.unitRepo.find({ order: { number: 'ASC' } }),
        this.lessonGatingService.getPublishedLessonOrder(),
        this.coinsEarnedToday(userId),
      ]);

    const completedCount = completedRecords.length;
    const percentage = totalLessons > 0 ? Math.round((completedCount / totalLessons) * 100) : 0;
    const avgScore = completedCount
      ? Math.round(completedRecords.reduce((s, p) => s + (p.score ?? 0), 0) / completedCount)
      : 0;

    // ── Bo'lim (unit) bo'yicha progress ──────────────────────────────────────
    // Bosh sahifadagi "Darslar" kartasi butun kursdagi 27 ta darsni emas,
    // FOYDALANUVCHI TURGAN BO'LIMdagi darslarni ko'rsatadi ("suv" darajasi
    // shu nisbatdan chiqadi), pastda esa nechta bo'lim tugagani yoziladi.
    const completedSet = new Set(completedRecords.map((p) => p.lessonId));
    const lessonsOfUnit = (unitId: string) => allLessons.filter((l) => l.unitId === unitId);

    const completedUnits = units.filter((u) => {
      const ls = lessonsOfUnit(u.id);
      return ls.length > 0 && ls.every((l) => completedSet.has(l.id));
    }).length;

    // Joriy bo'lim = birinchi tugatilmagan darsning bo'limi; hammasi
    // tugagan bo'lsa — oxirgi bo'lim (karta 100% to'la turadi).
    const nextLesson = allLessons.find((l) => !completedSet.has(l.id));
    const currentUnit =
      (nextLesson ? units.find((u) => u.id === nextLesson.unitId) : undefined) ??
      units[units.length - 1];

    const unitLessons = currentUnit ? lessonsOfUnit(currentUnit.id) : [];
    const unitCompleted = unitLessons.filter((l) => completedSet.has(l.id)).length;

    const unitProgress = {
      unitId: currentUnit?.id ?? null,
      unitNumber: currentUnit?.number ?? null,
      unitTitle: currentUnit?.title ?? null,
      completedLessons: unitCompleted,
      totalLessons: unitLessons.length,
      percent: unitLessons.length > 0 ? Math.round((unitCompleted / unitLessons.length) * 100) : 0,
      completedUnits,
      totalUnits: units.length,
    };

    const today = new Date().toISOString().split('T')[0];
    const daily = await this.dailyRepo.findOne({ where: { userId, date: today } });

    const now = new Date();
    const oneWeekAgo = new Date(Date.now() - 7 * 86400000);
    // Lug'at statistikasi talabada FAQAT yetib kelgan darslar bo'yicha
    // (Lug'at bo'limi — `VocabularyService.getStudentStats` bilan bir xil to'plam)
    const reached = await this.lessonGatingService.getReachedLessonIds(userId);
    let totalWords: number, learningWords: number, masteredWords: number, overdueWords: number, weeklyNew: number;
    if (reached) {
      const ids = [...reached];
      const [row] = ids.length
        ? await this.vocabRelationRepo.query(
            // Bir ma'no bir necha darsda bo'lsa — bitta so'z (natija nusxalarda bir xil, 1792800000000)
            `SELECT count(DISTINCT mk)::int AS total,
                    count(DISTINCT mk) FILTER (WHERE uvp.status = 'learning')::int AS learning,
                    count(DISTINCT mk) FILTER (WHERE uvp.status = 'mastered')::int AS mastered,
                    count(DISTINCT mk) FILTER (WHERE uvp.next_review_at < $3)::int AS overdue,
                    count(DISTINCT mk) FILTER (WHERE uvp.created_at >= $4)::int AS weekly_new
               FROM vocabulary_relations r
               JOIN vocabularys src ON src.id = r.vocabulary_id
               JOIN vocabularys trg ON trg.id = r.translation_id
               CROSS JOIN LATERAL (SELECT vocab_norm(src.word) || '|' || vocab_norm(trg.word) AS mk) k
               LEFT JOIN user_vocabulary_progress uvp ON uvp.pair_id = r.id AND uvp.user_id = $1
              WHERE src.lang = 'en'
                AND src.lesson_id = ANY($2::uuid[])
                AND vocab_visible($1, src.lesson_id, src.set_no)`,
            [userId, ids, now, oneWeekAgo],
          )
        : [{}];
      totalWords = row?.total ?? 0;
      learningWords = row?.learning ?? 0;
      masteredWords = row?.mastered ?? 0;
      overdueWords = row?.overdue ?? 0;
      weeklyNew = row?.weekly_new ?? 0;
    } else {
      [totalWords, learningWords, masteredWords, overdueWords, weeklyNew] = await Promise.all([
        this.vocabRelationRepo.count(),
        this.vocabProgressRepo.count({ where: { userId, status: VocabStatus.learning } }),
        this.vocabProgressRepo.count({ where: { userId, status: VocabStatus.mastered } }),
        this.vocabProgressRepo.count({ where: { userId, nextReviewAt: LessThan(now) } }),
        this.vocabProgressRepo
          .createQueryBuilder('uvp')
          .where('uvp.user_id = :userId', { userId })
          .andWhere('uvp.created_at >= :oneWeekAgo', { oneWeekAgo })
          .getCount(),
      ]);
    }
    const prevAvgScore = Math.max(0, avgScore - (gamification?.xpWeekly ? 3 : 0));

    return {
      lessons: {
        completed: completedCount,
        total: totalLessons,
        percentage,
      },
      unitProgress,
      coins: {
        today: coinsToday,
        weekly: gamification?.xpWeekly ?? 0,
        total: gamification?.xpTotal ?? 0,
      },
      words: {
        total: totalWords,
        learning: learningWords,
        mastered: masteredWords,
        overdue: overdueWords,
        weeklyNew,
      },
      averageScore: {
        score: avgScore,
        change: avgScore - prevAvgScore,
      },
      dailyGoal: {
        targetMinutes: daily?.goalMinutes ?? 20,
        completedMinutes: daily?.minutesSpent ?? 0,
      },
    };
  }

  /**
   * Reyting (jami coin = user_gamification.xp_total bo'yicha).
   * O'rin = o'zidan KO'P coinli o'quvchilar soni + 1 (teng coinlilar bir xil o'rinda).
   * Umumiy reytingga faqat faol, mehmon bo'lmagan studentlar kiradi
   * (mehmon o'zi ko'radi — o'zi hisobga qo'shiladi).
   */
  async getRating(userId: string) {
    const me = await this.gamificationRepo.findOne({ where: { userId } });
    const myCoins = me?.xpTotal ?? 0;

    const rankQuery = async (groupId: string | null) => {
      const params: any[] = [userId, myCoins];
      let join = '';
      if (groupId) {
        params.push(groupId);
        join = 'INNER JOIN group_members gm ON gm.user_id = u.id AND gm.group_id = $3';
      }
      const [row] = await this.gamificationRepo.query(
        `SELECT
           COUNT(*) FILTER (WHERE COALESCE(g.xp_total, 0) > $2)::int AS ahead,
           COUNT(*)::int AS total,
           MIN(COALESCE(g.xp_total, 0)) FILTER (WHERE COALESCE(g.xp_total, 0) > $2)::int AS next_coins
         FROM users u
         LEFT JOIN user_gamification g ON g.user_id = u.id
         ${join}
         WHERE u.role = 'student' AND u.is_active = true AND (u.is_guest = false OR u.id = $1)`,
        params,
      );
      const total = Math.max(Number(row?.total ?? 0), 1);
      const rank = Number(row?.ahead ?? 0) + 1;
      return {
        rank,
        total,
        // keyingi (yuqoridagi) o'ringa chiqish uchun kerak bo'lgan coin; 1-o'rinda null
        coinsToNext: row?.next_coins != null ? Number(row.next_coins) - myCoins + 1 : null,
      };
    };

    const group = await this.lessonGatingService.findStudentGroup(userId);

    const [overall, inGroup] = await Promise.all([
      rankQuery(null),
      group ? rankQuery(group.id) : Promise.resolve(null),
    ]);

    return {
      coins: myCoins,
      group: group && inGroup ? { groupId: group.id, groupName: group.name, ...inGroup } : null,
      overall,
    };
  }

  async getStreak(userId: string) {
    const gamification = await this.gamificationRepo.findOne({ where: { userId } });

    return {
      currentStreak: gamification?.streakCurrent ?? 0,
      longestStreak: gamification?.streakMax ?? 0,
      lastActivity: gamification?.lastActivityDate
        ? new Date(gamification.lastActivityDate).toISOString()
        : null,
    };
  }

  async getCurrentLesson(userId: string) {
    // Bo'lim holati hisobga olinmaydi — getPublishedLessonOrder bilan bir xil qoida
    const units = await this.unitRepo.find({ order: { number: 'ASC' } });

    const allLessons = await this.lessonGatingService.getPublishedLessonOrder();

    const completedSet = new Set<string>();
    const records = await this.progressRepo.find({ where: { userId, status: LessonProgressStatus.completed } });
    records.forEach((p) => completedSet.add(p.lessonId));

    const totalLessons = allLessons.length;
    const completedCount = completedSet.size;
    const totalSections = units.length;
    const completedSections = units.filter((u) => {
      const unitLessons = allLessons.filter((l) => l.unitId === u.id);
      return unitLessons.length > 0 && unitLessons.every((l) => completedSet.has(l.id));
    }).length;

    const nextLessonIndex = allLessons.findIndex((l) => !completedSet.has(l.id));
    if (nextLessonIndex === -1) return null;

    const nextLesson = allLessons[nextLessonIndex];
    const progress = completedCount > 0 ? Math.round((completedCount / totalLessons) * 100) : 0;

    // Mehmon: birinchi 3 ta darsdan keyingisi — akkaunt saqlanmaguncha yopiq
    const guestOpen = await this.lessonGatingService.getGuestOpenLessonIds(userId);
    if (guestOpen && !guestOpen.has(nextLesson.id)) {
      const unit = units.find((u) => u.id === nextLesson.unitId);
      return {
        status: 'locked' as const,
        reason: 'guest' as const,
        lockedLessonId: nextLesson.id,
        lockedLessonTitle: nextLesson.lessonName,
        groupId: null,
        message: GUEST_LESSON_LIMIT_MESSAGE,
        sectionNumber: unit?.number ?? null,
        totalSections,
        completedSections,
        progress,
      };
    }

    const { ceilingIndex, groupId } = await this.lessonGatingService.computeEffectiveCeiling(userId);

    if (ceilingIndex !== null && nextLessonIndex > ceilingIndex) {
      const unit = units.find((u) => u.id === nextLesson.unitId);
      return {
        status: 'locked' as const,
        reason: 'group' as const,
        lockedLessonId: nextLesson.id,
        lockedLessonTitle: nextLesson.lessonName,
        groupId,
        message: 'Guruhingiz hali bu darsga yetib kelmadi',
        sectionNumber: unit?.number ?? null,
        totalSections,
        completedSections,
        progress,
      };
    }

    const unit = units.find((u) => u.id === nextLesson.unitId);
    return {
      status: 'unlocked' as const,
      lessonId: nextLesson.id,
      title: nextLesson.lessonName,
      sectionNumber: unit?.number ?? null,
      totalSections,
      completedSections,
      remainingMinutes: nextLesson.estimatedMinutes,
      progress,
    };
  }

  async getDailyGoals(userId: string) {
    const today = new Date().toISOString().split('T')[0];
    const daily = await this.dailyRepo.findOne({ where: { userId, date: today } });

    const vocabReviewed = daily?.vocabularyReviewed ?? 0;
    const listeningDone = daily?.listeningDone ?? false;

    const completedRecords = await this.progressRepo.find({
      where: { userId, status: LessonProgressStatus.completed },
    });

    const todayCompleted = completedRecords.some((p) => {
      if (!p.completedAt) return false;
      return new Date(p.completedAt).toISOString().split('T')[0] === today;
    });

    return [
      {
        id: 'lesson',
        label: 'Dars tugatish',
        completed: todayCompleted,
      },
      {
        id: 'vocab',
        label: "10 ta yangi so'z",
        completed: vocabReviewed >= 10,
      },
      {
        id: 'listening',
        label: 'Listening mashqi',
        completed: listeningDone,
      },
    ];
  }
  /**
   * GET /home/activity — Profil sahifasi uchun (2026-12-12):
   *  - week: joriy hafta (Du..Ya) har kuni o'qilgan daqiqalar (`daily_tracking.minutes_spent`)
   *  - weekMinutes: hafta jami
   *  - mangu: bellashuvlar soni (tugagan, oxirigacha qolgan), 1-o'rinlar, Mangu'dan yutilgan coin
   *
   * Diqqat: `daily_tracking.date` UTC sanasi bilan yoziladi, shuning uchun hafta kunlari ham
   * UTC sanasi bilan olinadi (yozuv bilan bir xil bo'lsin).
   */
  async getActivity(userId: string) {
    const today = new Date();
    const todayIso = today.toISOString().split('T')[0];
    const dow = (today.getUTCDay() + 6) % 7; // Du=0 .. Ya=6
    const monday = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - dow));
    const days: string[] = [];
    for (let k = 0; k < 7; k++) {
      const d = new Date(monday);
      d.setUTCDate(monday.getUTCDate() + k);
      days.push(d.toISOString().split('T')[0]);
    }

    const rows = await this.dailyRepo
      .createQueryBuilder('d')
      .select(['d.date AS date', 'd.minutes_spent AS minutes'])
      .where('d.user_id = :userId', { userId })
      .andWhere('d.date BETWEEN :from AND :to', { from: days[0], to: days[6] })
      .getRawMany<{ date: string | Date; minutes: number }>();
    const byDate = new Map<string, number>();
    for (const r of rows) {
      const key = r.date instanceof Date ? r.date.toISOString().split('T')[0] : String(r.date).slice(0, 10);
      byDate.set(key, Number(r.minutes) || 0);
    }
    const week = days.map((date) => ({
      date,
      minutes: byDate.get(date) ?? 0,
      isToday: date === todayIso,
      isFuture: date > todayIso,
    }));
    const weekMinutes = week.reduce((a, d) => a + d.minutes, 0);

    const [m] = await this.dailyRepo.manager.query(
      `SELECT
         COUNT(*)::int AS played,
         COUNT(*) FILTER (WHERE p.place = 1 AND p.score > 0)::int AS wins
       FROM mangu_participants p
       JOIN mangu_matches mm ON mm.id = p.match_id
       WHERE p.user_id = $1 AND p.status = 'accepted' AND mm.status = 'finished'`,
      [userId],
    );
    const [c] = await this.dailyRepo.manager.query(
      `SELECT COALESCE(SUM(amount), 0)::int AS coins
         FROM xp_transactions WHERE user_id = $1 AND source = 'mangu'`,
      [userId],
    );

    return {
      week,
      weekMinutes,
      mangu: {
        played: m?.played ?? 0,
        wins: m?.wins ?? 0,
        coins: c?.coins ?? 0,
      },
    };
  }
}
