import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { loadStudentSkills, type SkillKey } from 'src/common/utils/student-skills';
import { countVocabMeanings } from 'src/modules/vocabulary/vocabulary-meta.util';
import { LessonProgress } from 'src/common/core/entitys/lesson-progress.entity';
import { Lesson } from 'src/common/core/entitys/lesson.entity';
import { Group } from 'src/common/core/entitys/group.entity';
import {
  UserVocabularyProgress,
  VocabStatus,
} from 'src/common/core/entitys/user-vocabulary-progress.entity';
import { LessonProgressStatus } from 'src/common/utils/enum';

@Injectable()
export class StatisticsService {
  constructor(
    @InjectRepository(LessonProgress)
    private readonly progressRepo: Repository<LessonProgress>,

    @InjectRepository(Lesson)
    private readonly lessonRepo: Repository<Lesson>,

    @InjectRepository(Group)
    private readonly groupRepo: Repository<Group>,

    @InjectRepository(UserVocabularyProgress)
    private readonly vocabProgressRepo: Repository<UserVocabularyProgress>,

    @InjectDataSource()
    private readonly ds: DataSource,
  ) {}

  /** Foizga qarab taxminiy CEFR darajasi (statik B1 o'rniga). */
  private pctToLevel(pct: number): string {
    if (pct >= 90) return 'C1';
    if (pct >= 75) return 'B2';
    if (pct >= 55) return 'B1';
    if (pct >= 35) return 'A2';
    return 'A1';
  }

  /** Berilgan ustun bo'yicha null bo'lmagan ballar o'rtachasi (0 agar yo'q). */
  private avgOf(rows: LessonProgress[], field: keyof LessonProgress): number {
    const vals = rows
      .map((p) => p[field] as number | null)
      .filter((v): v is number => v != null);
    if (!vals.length) return 0;
    return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  }

  async getStudentStatistics(userId: string, lessonId: string) {
    const progress = await this.progressRepo.findOne({ where: { userId, lessonId } });

    return {
      lesson_id: lessonId,
      user_id: userId,
      status: progress?.status ?? LessonProgressStatus.not_started,
      score: progress?.score ?? 0,
      completed_at: progress?.completedAt ?? null,
    };
  }

  async getGroupStatistics(groupId: string) {
    const group = await this.groupRepo.findOne({
      where: { id: groupId },
      relations: ['members'],
    });
    if (!group) return null;

    const memberIds = group.members.map((m) => m.id);
    const progressData = memberIds.length
      ? await this.progressRepo
          .createQueryBuilder('p')
          .where('p.userId IN (:...memberIds)', { memberIds })
          .getMany()
      : [];

    const statisticsByStudent: Record<string, any> = {};
    group.members.forEach((member) => {
      const memberProgress = progressData.filter((p) => p.userId === member.id);
      const completedCount = memberProgress.filter((p) => p.status === LessonProgressStatus.completed).length;
      const avgScore =
        completedCount > 0
          ? (memberProgress.filter((p) => p.score != null).reduce((acc, p) => acc + (p.score ?? 0), 0) / completedCount).toFixed(1)
          : 0;

      statisticsByStudent[member.id] = {
        username: member.username ?? member.id,
        lessons_completed: completedCount,
        average_score: avgScore,
      };
    });

    const totalCompleted = progressData.filter((p) => p.status === LessonProgressStatus.completed).length;
    const classAverageScore =
      totalCompleted > 0
        ? (progressData.filter((p) => p.score != null).reduce((acc, p) => acc + (p.score ?? 0), 0) / totalCompleted).toFixed(1)
        : 0;

    return {
      group_id: groupId,
      group_name: group.name,
      member_count: group.members.length,
      completed_count: totalCompleted,
      class_average_score: classAverageScore,
      statistics_by_student: statisticsByStudent,
    };
  }

  async getLessonStatistics(lessonId: string) {
    const lesson = await this.lessonRepo.findOne({ where: { id: lessonId } });
    if (!lesson) return null;

    const progressData = await this.progressRepo.find({ where: { lessonId } });
    const completedCount = progressData.filter((p) => p.status === LessonProgressStatus.completed).length;
    const averageScore =
      completedCount > 0
        ? (progressData.filter((p) => p.score != null).reduce((acc, p) => acc + (p.score ?? 0), 0) / completedCount).toFixed(1)
        : 0;

    return {
      lesson_id: lessonId,
      lessonName: lesson.lessonName,
      total_students: progressData.length,
      completed_students: completedCount,
      average_score: averageScore,
    };
  }

  async getUserOverallStatistics(userId: string) {
    const allProgress = await this.progressRepo.find({ where: { userId } });
    if (allProgress.length === 0) {
      return {
        user_id: userId,
        total_lessons: 0,
        completed_lessons: 0,
        average_score: 0,
      };
    }

    const completedCount = allProgress.filter((p) => p.status === LessonProgressStatus.completed).length;
    const scored = allProgress.filter((p) => p.score != null);
    const averageScore = scored.length
      ? (scored.reduce((acc, p) => acc + (p.score ?? 0), 0) / scored.length).toFixed(1)
      : 0;

    return {
      user_id: userId,
      total_lessons: allProgress.length,
      completed_lessons: completedCount,
      average_score: averageScore,
    };
  }

  async getMyStats(userId: string) {
    const allProgress = await this.progressRepo.find({ where: { userId } });
    const completedCount = allProgress.filter((p) => p.status === LessonProgressStatus.completed).length;
    const scored = allProgress.filter((p) => p.score != null);
    const avgScore = scored.length
      ? Math.round(scored.reduce((s, p) => s + (p.score ?? 0), 0) / scored.length)
      : 0;

    // Ko'nikma foizlari (2026-11-22) — teacher panel (monitoring) bilan YAGONA hisob: utils/student-skills.ts.
    // Avval lesson_progress.*_score ustunlaridan olinardi: vocabulary_score hech yozilmaydi (Lug'at doim 0),
    // ilova ichidagi grammatika/reading/listening `exercise_results` da — teacher panel bilan mos kelmasdi.
    // Ma'lumot yo'q ko'nikma — pct/level null (0 emas).
    const { skills: list } = await loadStudentSkills(this.ds, userId);
    const weeklyDelta = await this.skillWeeklyDelta(userId, list);
    const pctOf = (k: SkillKey) => list.find((s) => s.key === k)?.pct ?? null;
    const skill = (k: SkillKey) => {
      const pct = pctOf(k);
      return { level: pct == null ? null : this.pctToLevel(pct), pct };
    };

    // Haqiqiy lug'at holati
    const [learnedWords, masteredWords] = await Promise.all([
      countVocabMeanings(this.vocabProgressRepo, userId, [VocabStatus.learning, VocabStatus.mastered]),
      countVocabMeanings(this.vocabProgressRepo, userId, [VocabStatus.mastered]),
    ]);
    const retention = learnedWords ? Math.round((masteredWords / learnedWords) * 100) : 0;

    // CEFR — Reading, Grammar, Listening, Lug'at; faqat ishlangan bo'limlar
    const cefrParts = (['reading', 'grammar', 'listening', 'vocabulary'] as SkillKey[])
      .map(pctOf)
      .filter((v): v is number => v != null);
    const cefrProgress = cefrParts.length
      ? Math.round(cefrParts.reduce((a, b) => a + b, 0) / cefrParts.length)
      : 0;

    return {
      cefr_level: this.pctToLevel(cefrProgress),
      cefr_progress: cefrProgress,
      skills: {
        reading: skill('reading'),
        grammar: skill('grammar'),
        writing: skill('writing'),
        vocabulary: { ...skill('vocabulary'), word_count: learnedWords },
        listening: skill('listening'),
        speaking: skill('speaking'),
      },
      vocabulary: {
        total: learnedWords,
        retention,
        by_level: [],
      },
      activity_heatmap: [],
      weekly_minutes: [],
      gamification: null,
      completed_lessons: completedCount,
      avg_score: avgScore,
      /** Joriy hafta (dushanbadan) o'zgarishi, foiz punktida; o'tgan hafta ma'lumoti yo'q — null */
      weekly_delta: weeklyDelta,
    };
  }

  /**
   * Ko'nikmalar haftalik o'zgarishi (2026-12-12). Joriy hafta snapshoti yangilanadi (upsert),
   * o'zgarish = joriy foiz − oldingi eng yaqin haftaning oxirgi foizi. Xato bo'lsa — hammasi null
   * (ko'nikmalar kartasi baribir chiqadi, o'zgarish shunchaki ko'rinmaydi).
   */
  private async skillWeeklyDelta(userId: string, list: { key: string; pct: number | null }[]) {
    const empty: Record<string, number | null> = Object.fromEntries(list.map((x) => [x.key, null]));
    try {
      const current: Record<string, number | null> = Object.fromEntries(list.map((x) => [x.key, x.pct]));
      const week = `(date_trunc('week', now() AT TIME ZONE 'Asia/Tashkent'))::date`;
      await this.ds.query(
        `INSERT INTO skill_snapshots (user_id, week_start, skills, updated_at)
         VALUES ($1, ${week}, $2::jsonb, now())
         ON CONFLICT (user_id, week_start) DO UPDATE SET skills = EXCLUDED.skills, updated_at = now()`,
        [userId, JSON.stringify(current)],
      );
      const [prev] = await this.ds.query(
        `SELECT skills FROM skill_snapshots
          WHERE user_id = $1 AND week_start < ${week}
          ORDER BY week_start DESC LIMIT 1`,
        [userId],
      );
      if (!prev?.skills) return empty;
      const out: Record<string, number | null> = {};
      for (const x of list) {
        const before = prev.skills[x.key];
        out[x.key] = x.pct != null && typeof before === 'number' ? Math.round(x.pct - before) : null;
      }
      return out;
    } catch {
      return empty;
    }
  }

  async updateProgress(userId: string, lessonId: string, data: Partial<LessonProgress>) {
    let progress = await this.progressRepo.findOne({ where: { userId, lessonId } });

    if (!progress) {
      progress = this.progressRepo.create({ userId, lessonId, ...data });
    } else {
      Object.assign(progress, data);
    }

    return this.progressRepo.save(progress);
  }
}
