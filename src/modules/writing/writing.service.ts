import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { LessonWritingTask } from 'src/common/core/entitys/lesson-writing-task.entity';
import {
  WRITING_CRITERIA,
  WritingCriterion,
  WritingFix,
  WritingScores,
  WritingStatus,
  WritingSubmission,
} from 'src/common/core/entitys/writing-submission.entity';
import { NotificationType, Role, XpSource } from 'src/common/utils/enum';
import { countWords, isWritingReady, toAppWriting } from 'src/common/utils/writing-task';
import { LessonScoreService } from 'src/common/services/lesson-score.service';
import { XpService } from '../gamification/xp.service';
import { NotificationsService } from '../notifications/notifications.service';

interface Viewer {
  sub: string;
  role: string;
}

/** 3+ ball olgan mezon = 1 coin (har ish, har mezon uchun bir marta) */
const COIN_MIN_SCORE = 3;
const MAX_TEXT = 8000;
const CRITERION_MAX = 5;

const isAdmin = (v: Viewer) => v.role === Role.admin || v.role === Role.superAdmin;

/** Speaking bilan bir xil: o'z guruhidagilar + hech qaysi guruhda yo'qlar; admin — hammasi. `$1` viewer, `$2` admin */
const VISIBLE_SQL = (userCol: string) => `(
  $2::boolean
  OR EXISTS (SELECT 1 FROM group_members m JOIN groups g ON g.id = m.group_id
              WHERE m.user_id = ${userCol} AND g.teacher_id = $1)
  OR NOT EXISTS (SELECT 1 FROM group_members m WHERE m.user_id = ${userCol})
)`;

export interface SubmitWritingDto {
  taskId: string;
  itemNo: string;
  text: string;
  timeSpentSec?: number;
}

export interface GradeWritingDto {
  scores?: WritingScores;
  fixes?: { wrong: string; right: string; kind?: string; note?: string | null }[];
  comment?: string | null;
  /** true — baholash yakunlanadi: foiz, coin, bildirishnoma */
  final?: boolean;
}

/** Yig'indi / 25 → foiz; biror mezon baholanmagan bo'lsa null */
function percentOf(scores: WritingScores): number | null {
  const vals = WRITING_CRITERIA.map((k) => scores[k]);
  if (vals.some((v) => v == null)) return null;
  const sum = vals.reduce<number>((a, v) => a + Number(v), 0);
  return Math.round((sum / (WRITING_CRITERIA.length * CRITERION_MAX)) * 100);
}

/**
 * WRITING (2026-11): teacher darsga Part 1 / Part 2 beradi → o'quvchi ilovada yozib yuboradi →
 * teacher 5 mezon bo'yicha (0–5) baholaydi yoki qayta yozishga qaytaradi.
 * Baho → `lesson_progress.writing_score` (shu darsdagi baholangan ishlar o'rtachasi) + coin + bildirishnoma.
 */
@Injectable()
export class WritingService {
  private readonly logger = new Logger(WritingService.name);

  constructor(
    @InjectRepository(LessonWritingTask) private readonly taskRepo: Repository<LessonWritingTask>,
    @InjectRepository(WritingSubmission) private readonly repo: Repository<WritingSubmission>,
    @InjectDataSource() private readonly ds: DataSource,
    private readonly xp: XpService,
    private readonly lessonScore: LessonScoreService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── O'quvchi ───────────────────────────────────────────────────────────

  /** GET /writing/lessons/:lessonId — darsdagi tayyor topshiriqlar va mening ishlarim */
  async forLesson(userId: string, lessonId: string) {
    const tasks = (await this.taskRepo.find({ where: { lessonId }, order: { orderIndex: 'ASC' } })).filter(isWritingReady);
    const subs = await this.repo.find({ where: { userId, lessonId } });
    return {
      tasks: tasks.map(toAppWriting),
      submissions: await Promise.all(subs.map((s) => this.studentView(s))),
    };
  }

  /** POST /writing/lessons/:lessonId — ishni yuborish (yangi, navbatdagi yoki qaytarilganini almashtirish) */
  async submit(userId: string, lessonId: string, dto: SubmitWritingDto) {
    const task = await this.taskRepo.findOne({ where: { id: String(dto?.taskId ?? ''), lessonId } }).catch(() => null);
    if (!task || !isWritingReady(task)) throw new NotFoundException('Writing topshirig\'i topilmadi');
    const item = task.items.find((i) => i.no === String(dto.itemNo) && i.prompt.trim());
    if (!item) throw new BadRequestException("Topshiriq raqami noto'g'ri");

    const text = String(dto.text ?? '').replace(/\r\n/g, '\n').trim().slice(0, MAX_TEXT);
    const wordCount = countWords(text);
    if (wordCount < item.minWords) {
      throw new BadRequestException(`Kamida ${item.minWords} ta so'z yozing (hozir ${wordCount})`);
    }

    const existing = await this.repo.findOne({ where: { userId, taskId: task.id, itemNo: item.no } });
    if (existing?.status === WritingStatus.graded) {
      throw new BadRequestException('Bu ish baholangan — qayta yuborib bo\'lmaydi');
    }
    const row = existing ?? this.repo.create({ userId, lessonId, taskId: task.id, itemNo: item.no, coins: 0, scores: {}, fixes: [] });
    row.title = item.title;
    row.prompt = item.prompt;
    row.minWords = item.minWords;
    row.maxWords = item.maxWords;
    row.text = text;
    row.wordCount = wordCount;
    row.timeSpentSec = Math.max(0, Math.min(6 * 3600, Math.round(Number(dto.timeSpentSec) || 0)));
    row.status = WritingStatus.pending;
    row.submittedAt = new Date();
    row.seenAt = null;
    return this.studentView(await this.repo.save(row));
  }

  /** POST /writing/:id/seen — o'quvchi baho yoki qaytarishni ko'rdi */
  async markSeen(userId: string, id: string) {
    await this.repo.update({ id, userId }, { seenAt: new Date() });
    return { ok: true };
  }

  private async studentView(s: WritingSubmission) {
    let teacherName: string | null = null;
    if (s.gradedBy) {
      const [t] = await this.ds.query(`SELECT first_name, last_name FROM users WHERE id = $1`, [s.gradedBy]);
      teacherName = t ? [t.first_name, t.last_name].filter(Boolean).join(' ') || null : null;
    }
    const graded = s.status === WritingStatus.graded;
    const reviewed = graded || s.status === WritingStatus.returned;
    // Namuna matni faqat baholangandan keyin; undan oldin faqat «bor» belgisi (ilova qulflangan karta ko'rsatadi)
    let sample: string | null = null;
    let hasSample = false;
    if (s.taskId) {
      const t = await this.taskRepo.findOne({ where: { id: s.taskId } });
      const found = t?.items.find((i) => i.no === s.itemNo)?.sample?.trim() || null;
      hasSample = !!found;
      if (graded) sample = found;
    }
    return {
      id: s.id,
      taskId: s.taskId,
      itemNo: s.itemNo,
      title: s.title,
      status: s.status,
      text: s.text,
      wordCount: s.wordCount,
      submittedAt: s.submittedAt,
      gradedAt: s.gradedAt,
      percent: graded ? s.percent : null,
      coins: s.coins,
      scores: graded ? s.scores : {},
      fixes: reviewed ? (s.fixes ?? []) : [],
      comment: reviewed ? s.comment : null,
      teacherName,
      sample,
      hasSample,
      seen: !!s.seenAt,
    };
  }

  // ── Teacher ────────────────────────────────────────────────────────────

  private async assertVisible(viewer: Viewer, studentId: string) {
    const [ok] = await this.ds.query(`SELECT 1 FROM users u WHERE u.id = $3 AND ${VISIBLE_SQL('u.id')}`, [
      viewer.sub,
      isAdmin(viewer),
      studentId,
    ]);
    if (!ok) throw new ForbiddenException("Bu o'quvchi sizning guruhingizda emas");
  }

  /** GET /teacher/writing?status=pending|returned|graded&lessonId=&search=&page= */
  async list(viewer: Viewer, q: { status?: string; lessonId?: string; search?: string; page?: number }) {
    const status = Object.values(WritingStatus).includes(q.status as WritingStatus)
      ? (q.status as WritingStatus)
      : WritingStatus.pending;
    const limit = 30;
    const page = Math.max(1, Number(q.page) || 1);
    const search = q.search?.trim() || null;
    const lessonId = q.lessonId && /^[0-9a-f-]{36}$/i.test(q.lessonId) ? q.lessonId : null;
    const base: unknown[] = [viewer.sub, isAdmin(viewer), search ? `%${search}%` : null, lessonId];
    const where = `${VISIBLE_SQL('s.user_id')}
      AND ($4::uuid IS NULL OR s.lesson_id = $4)
      AND ($3::text IS NULL OR u.first_name ILIKE $3 OR u.last_name ILIKE $3 OR u.username ILIKE $3
           OR l.lesson_name ILIKE $3)`;

    const [rows, counts] = await Promise.all([
      this.ds.query(
        `SELECT s.id, s.status, s.item_no, s.title, s.word_count, s.min_words, s.max_words, s.percent,
                s.submitted_at, s.graded_at, s.lesson_id, l.lesson_name, l.order_index, un.number AS unit_number,
                u.id AS user_id, u.first_name, u.last_name, u.username, u.avatar_url, u.is_guest,
                (SELECT string_agg(g.name, ', ' ORDER BY g.name)
                   FROM group_members m JOIN groups g ON g.id = m.group_id WHERE m.user_id = u.id) AS group_names
           FROM writing_submissions s
           JOIN users u ON u.id = s.user_id
           JOIN lessons l ON l.id = s.lesson_id
           LEFT JOIN units un ON un.id = l.unit_id
          WHERE s.status = $5 AND ${where}
          ORDER BY ${status === WritingStatus.graded ? 's.graded_at DESC NULLS LAST' : 's.submitted_at ASC'}
          LIMIT $6 OFFSET $7`,
        [...base, status, limit, (page - 1) * limit],
      ),
      this.ds.query(
        `SELECT s.status, count(*)::int AS n
           FROM writing_submissions s
           JOIN users u ON u.id = s.user_id
           JOIN lessons l ON l.id = s.lesson_id
          WHERE ${where}
          GROUP BY s.status`,
        base,
      ),
    ]);
    const countOf = (st: string) => Number(counts.find((c: any) => c.status === st)?.n ?? 0);
    return {
      counts: {
        pending: countOf(WritingStatus.pending),
        returned: countOf(WritingStatus.returned),
        graded: countOf(WritingStatus.graded),
      },
      page,
      limit,
      items: rows.map((r: any) => this.rowView(r)),
    };
  }

  /**
   * GET /teacher/writing/stats?lessonId= — sahifa kartalari: navbat, bugun baholangan, o'rtacha foiz,
   * so'z chegarasidan tashqari ishlar, eng past mezon. Hafta/kun — Toshkent bo'yicha.
   */
  async stats(viewer: Viewer, lessonId?: string) {
    const lid = lessonId && /^[0-9a-f-]{36}$/i.test(lessonId) ? lessonId : null;
    const DAY = `(date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent')`;
    const [head] = await this.ds.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE s.status = 'pending')::int AS pending,
              count(*) FILTER (WHERE s.status = 'returned')::int AS returned,
              min(s.submitted_at) FILTER (WHERE s.status = 'pending') AS oldest_pending_at,
              count(*) FILTER (WHERE s.status = 'graded' AND s.graded_at >= ${DAY})::int AS graded_today,
              round(avg(s.percent) FILTER (WHERE s.status = 'graded'))::int AS avg_percent,
              count(*) FILTER (WHERE s.status = 'pending'
                AND (s.word_count < s.min_words OR (s.max_words > 0 AND s.word_count > s.max_words)))::int AS off_limit,
              ${WRITING_CRITERIA.map(
                (k) => `avg((s.scores->>'${k}')::float) FILTER (WHERE s.status = 'graded') AS c_${k}`,
              ).join(',\n              ')}
         FROM writing_submissions s
        WHERE ${VISIBLE_SQL('s.user_id')} AND ($3::uuid IS NULL OR s.lesson_id = $3)`,
      [viewer.sub, isAdmin(viewer), lid],
    );
    const criteria = WRITING_CRITERIA.map((k) => ({
      key: k,
      avg: head?.[`c_${k}`] == null ? null : Math.round(Number(head[`c_${k}`]) * 10) / 10,
    }));
    const weakest = criteria.filter((c) => c.avg != null).sort((a, b) => a.avg! - b.avg!)[0] ?? null;
    // Dars muharriri: har topshiriq qatori uchun «N topshirdi · M navbatda»
    const items: { task_id: string; item_no: string; submitted: number; pending: number; avg_percent: number | null }[] = lid
      ? await this.ds.query(
          `SELECT s.task_id, s.item_no, count(*)::int AS submitted,
                  count(*) FILTER (WHERE s.status = 'pending')::int AS pending,
                  round(avg(s.percent) FILTER (WHERE s.status = 'graded'))::int AS avg_percent
             FROM writing_submissions s
            WHERE ${VISIBLE_SQL('s.user_id')} AND s.lesson_id = $3 AND s.task_id IS NOT NULL
            GROUP BY s.task_id, s.item_no`,
          [viewer.sub, isAdmin(viewer), lid],
        )
      : [];
    return {
      items: items.map((r) => ({
        taskId: r.task_id,
        itemNo: r.item_no,
        submitted: r.submitted,
        pending: r.pending,
        avgPercent: r.avg_percent == null ? null : Number(r.avg_percent),
      })),
      total: head?.total ?? 0,
      pending: head?.pending ?? 0,
      returned: head?.returned ?? 0,
      oldestPendingAt: head?.oldest_pending_at ?? null,
      gradedToday: head?.graded_today ?? 0,
      avgPercent: head?.avg_percent ?? null,
      offLimit: head?.off_limit ?? 0,
      criteria,
      weakest,
    };
  }

  private rowView(r: any) {
    return {
      id: r.id,
      status: r.status,
      itemNo: r.item_no,
      title: r.title,
      wordCount: r.word_count,
      minWords: r.min_words,
      maxWords: r.max_words,
      percent: r.percent,
      submittedAt: r.submitted_at,
      gradedAt: r.graded_at,
      student: {
        id: r.user_id,
        firstName: r.first_name,
        lastName: r.last_name,
        username: r.username,
        avatarUrl: r.avatar_url,
        isGuest: !!r.is_guest,
        groups: r.group_names ?? null,
      },
      lesson: {
        id: r.lesson_id,
        code: r.unit_number != null ? `${r.unit_number}.${r.order_index}` : `${r.order_index}`,
        title: r.lesson_name,
      },
    };
  }

  /** GET /teacher/writing/:id — matn, topshiriq (vaziyat, kelgan xat), baho */
  async detail(viewer: Viewer, id: string) {
    const [r] = await this.ds.query(
      `SELECT s.*, l.lesson_name, l.order_index, un.number AS unit_number,
              u.id AS user_id, u.first_name, u.last_name, u.username, u.avatar_url, u.is_guest,
              (SELECT string_agg(g.name, ', ' ORDER BY g.name)
                 FROM group_members m JOIN groups g ON g.id = m.group_id WHERE m.user_id = u.id) AS group_names,
              (SELECT concat_ws(' ', t.first_name, t.last_name) FROM users t WHERE t.id = s.graded_by) AS grader_name,
              wt.kind AS task_kind, wt.context AS task_context, wt.source_text AS task_source, wt.genre AS task_genre
         FROM writing_submissions s
         JOIN users u ON u.id = s.user_id
         JOIN lessons l ON l.id = s.lesson_id
         LEFT JOIN units un ON un.id = l.unit_id
         LEFT JOIN lesson_writing_tasks wt ON wt.id = s.task_id
        WHERE s.id = $1`,
      [id],
    );
    if (!r) throw new NotFoundException('Ish topilmadi');
    await this.assertVisible(viewer, r.user_id);
    return {
      ...this.rowView(r),
      prompt: r.prompt,
      text: r.text,
      timeSpentSec: r.time_spent_sec,
      scores: r.scores ?? {},
      fixes: r.fixes ?? [],
      comment: r.comment,
      coins: r.coins,
      graderName: r.grader_name || null,
      task: r.task_kind
        ? { kind: r.task_kind, context: r.task_context, sourceText: r.task_source, genre: r.task_genre }
        : null,
    };
  }

  private sanitizeGrade(s: WritingSubmission, dto: GradeWritingDto) {
    if (dto.scores) {
      const next: WritingScores = { ...(s.scores ?? {}) };
      for (const k of WRITING_CRITERIA) {
        if (!(k in dto.scores)) continue;
        const v = dto.scores[k as WritingCriterion];
        if (v == null) next[k] = null;
        else {
          const n = Math.round(Number(v));
          if (!Number.isFinite(n) || n < 0 || n > CRITERION_MAX) throw new BadRequestException('Ball 0–5 oralig\'ida bo\'lsin');
          next[k] = n;
        }
      }
      s.scores = next;
    }
    if (dto.fixes) {
      s.fixes = dto.fixes
        .slice(0, 50)
        .map<WritingFix>((f) => ({
          wrong: String(f?.wrong ?? '').trim().slice(0, 300),
          right: String(f?.right ?? '').trim().slice(0, 300),
          kind: ['grammar', 'vocabulary', 'mechanics'].includes(String(f?.kind)) ? String(f.kind) : 'grammar',
          note: String(f?.note ?? '').trim().slice(0, 300) || null,
        }))
        .filter((f) => f.wrong || f.right);
    }
    if (dto.comment !== undefined) s.comment = String(dto.comment ?? '').trim().slice(0, 2000) || null;
  }

  /**
   * PUT /teacher/writing/:id/grade — ballar, tuzatishlar, izoh. `final` — 5 mezon ham baholangan bo'lishi shart:
   * foiz → `lesson_progress.writing_score`, coin (3+ ball olgan har mezon = 1, bir marta), bildirishnoma.
   */
  async grade(viewer: Viewer, id: string, dto: GradeWritingDto) {
    const s = await this.repo.findOne({ where: { id } });
    if (!s) throw new NotFoundException('Ish topilmadi');
    await this.assertVisible(viewer, s.userId);
    this.sanitizeGrade(s, dto);

    if (!dto.final) {
      await this.repo.save(s);
      return this.detail(viewer, id);
    }
    const percent = percentOf(s.scores);
    if (percent == null) throw new BadRequestException("Hamma mezonga ball qo'ying");
    const firstGrade = !s.gradedAt;
    s.percent = percent;
    s.status = WritingStatus.graded;
    s.gradedAt = new Date();
    s.gradedBy = viewer.sub;
    s.seenAt = null;

    let coins = 0;
    for (const k of WRITING_CRITERIA) {
      if (Number(s.scores[k]) < COIN_MIN_SCORE) continue;
      coins += await this.xp
        .award({
          userId: s.userId,
          amount: 1,
          source: XpSource.writing,
          referenceId: s.lessonId,
          referenceKey: `writing:${s.id}:${k}`,
        })
        .catch(() => 0);
    }
    s.coins = (s.coins ?? 0) + coins;
    await this.repo.save(s);

    await this.saveLessonScore(s.userId, s.lessonId);
    await this.notifyStudent(s, viewer.sub, firstGrade ? 'Writing baholandi' : 'Writing qayta baholandi').catch((e) =>
      this.logger.warn(`Writing bildirishnomasi yuborilmadi: ${(e as Error).message}`),
    );
    return this.detail(viewer, id);
  }

  /** POST /teacher/writing/:id/return — qayta yozishga qaytarish (izoh va tuzatishlar bilan) */
  async returnToStudent(viewer: Viewer, id: string, dto: GradeWritingDto) {
    const s = await this.repo.findOne({ where: { id } });
    if (!s) throw new NotFoundException('Ish topilmadi');
    await this.assertVisible(viewer, s.userId);
    if (s.status === WritingStatus.graded) throw new BadRequestException('Baholangan ishni qaytarib bo\'lmaydi');
    this.sanitizeGrade(s, dto);
    s.status = WritingStatus.returned;
    s.gradedBy = viewer.sub;
    s.seenAt = null;
    await this.repo.save(s);
    await this.notifyStudent(s, viewer.sub, 'Writing qayta yozishga qaytarildi').catch((e) =>
      this.logger.warn(`Writing bildirishnomasi yuborilmadi: ${(e as Error).message}`),
    );
    return this.detail(viewer, id);
  }

  /** `lesson_progress.writing_score` = shu darsdagi baholangan ishlar o'rtachasi → dars balli qayta hisoblanadi */
  private async saveLessonScore(userId: string, lessonId: string) {
    try {
      await this.ds.query(
        `WITH w AS (
           SELECT round(avg(percent))::int AS pct FROM writing_submissions
            WHERE user_id = $1 AND lesson_id = $2 AND status = 'graded' AND percent IS NOT NULL
         )
         INSERT INTO lesson_progress (user_id, lesson_id, status, writing_score, attempts, time_spent_sec)
         SELECT $1, $2, 'in_progress', w.pct, 1, 0 FROM w
         ON CONFLICT (user_id, lesson_id) DO UPDATE SET writing_score = EXCLUDED.writing_score, updated_at = now()`,
        [userId, lessonId],
      );
      await this.lessonScore.refresh(userId, lessonId);
    } catch (e) {
      this.logger.warn(`Writing balli yozilmadi (${userId}, ${lessonId}): ${(e as Error).message}`);
    }
  }

  private async notifyStudent(s: WritingSubmission, teacherId: string, title: string) {
    const [l] = await this.ds.query(
      `SELECT l.lesson_name, l.order_index, un.number AS unit_number
         FROM lessons l LEFT JOIN units un ON un.id = l.unit_id WHERE l.id = $1`,
      [s.lessonId],
    );
    const label = l ? `${l.unit_number != null ? `${l.unit_number}.${l.order_index}` : l.order_index}-dars · ${l.lesson_name}` : null;
    // Universal muharrir «Ochiq javob» (2026-12-19) — topshiriq raqami yo'q
    const what = `${s.exerciseItemId ? 'Ochiq javob' : `Task ${s.itemNo}`}${s.title ? ` · ${s.title}` : ''}`;
    await this.notifications.notify([s.userId], {
      type: NotificationType.teacher_message,
      title,
      body: `${label ? `${label}, ` : ''}${what}${s.status === WritingStatus.graded ? `: ${s.percent}%` : ''}${
        s.comment ? ` — «${s.comment.slice(0, 120)}»` : ''
      }`,
      senderId: teacherId,
      action: { type: 'lesson', id: s.lessonId, label },
      referenceId: s.id,
      referenceType: 'writing',
      channel: 'teacher',
      preference: 'teacherMessages',
    });
  }
}
