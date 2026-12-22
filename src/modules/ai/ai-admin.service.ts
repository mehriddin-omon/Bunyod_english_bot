import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Role } from 'src/common/utils/enum';
import { moodById } from './ai.constants';

type Viewer = { sub: string; role: string };

const isAdmin = (v: Viewer) => v.role === Role.admin || v.role === Role.superAdmin;

/** Writing/Speaking bilan bir xil: o'z guruhidagilar + hech qaysi guruhda yo'qlar; admin — hammasi. `$1` viewer, `$2` admin */
const VISIBLE_SQL = (userCol: string) => `(
  $2::boolean
  OR EXISTS (SELECT 1 FROM group_members m JOIN groups g ON g.id = m.group_id
              WHERE m.user_id = ${userCol} AND g.teacher_id = $1)
  OR NOT EXISTS (SELECT 1 FROM group_members m WHERE m.user_id = ${userCol})
)`;

const num = (x: unknown) => (x == null ? null : Number(x));
const round1 = (x: unknown) => (x == null ? null : Math.round(Number(x) * 10) / 10);

/**
 * PROFESSOR DINO — teacher va admin ko'rinishi (2026-12-21).
 *   Teacher: o'quvchi AI suhbatlari ro'yxati va transkript (faqat o'qish).
 *   Admin:   statistika — kunlik jami, o'quvchi/kun daqiqasi p50/p95, bosqichlar kechikishi, taxminiy narx.
 *            Mehriddin shu raqamlarga qarab kunlik limitni tanlaydi.
 */
@Injectable()
export class AiAdminService {
  constructor(private readonly ds: DataSource) {}

  /** GET /teacher/ai-chats?studentId=&search=&page= */
  async list(viewer: Viewer, q: { studentId?: string; search?: string; page?: string }) {
    const limit = 30;
    const page = Math.max(1, Number(q.page) || 1);
    const studentId = q.studentId && /^[0-9a-f-]{36}$/i.test(q.studentId) ? q.studentId : null;
    const search = q.search?.trim() ? `%${q.search.trim()}%` : null;
    const params: unknown[] = [viewer.sub, isAdmin(viewer), studentId, search];
    const where = `${VISIBLE_SQL('s.student_id')}
      AND ($3::uuid IS NULL OR s.student_id = $3)
      AND ($4::text IS NULL OR u.first_name ILIKE $4 OR u.last_name ILIKE $4 OR u.username ILIKE $4)`;

    const [rows, [{ total }]] = await Promise.all([
      this.ds.query(
        `SELECT s.id, s.student_id, s.mood, s.topic_type, s.level, s.started_at, s.ended_at, s.duration_sec, s.turns_count,
                s.student_words, s.score, s.coins_awarded, s.ended_reason, l.lesson_name,
                u.first_name, u.last_name, u.username, u.avatar_url
           FROM ai_sessions s
           JOIN users u ON u.id = s.student_id
           LEFT JOIN lessons l ON l.id = s.lesson_id
          WHERE ${where}
          ORDER BY s.started_at DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
        params,
      ),
      this.ds.query(
        `SELECT COUNT(*)::int AS total FROM ai_sessions s JOIN users u ON u.id = s.student_id WHERE ${where}`,
        params,
      ),
    ]);
    return {
      items: rows.map((r: any) => this.row(r)),
      total: Number(total),
      page,
      limit,
    };
  }

  /** GET /teacher/ai-chats/:id — transkript */
  async detail(viewer: Viewer, id: string) {
    const [r] = await this.ds.query(
      `SELECT s.*, l.lesson_name, u.first_name, u.last_name, u.username, u.avatar_url
         FROM ai_sessions s JOIN users u ON u.id = s.student_id LEFT JOIN lessons l ON l.id = s.lesson_id
        WHERE s.id = $1`,
      [id],
    );
    if (!r) throw new NotFoundException('Suhbat topilmadi');
    const [ok] = await this.ds.query(`SELECT 1 FROM users u WHERE u.id = $3 AND ${VISIBLE_SQL('u.id')}`, [
      viewer.sub,
      isAdmin(viewer),
      r.student_id,
    ]);
    if (!ok) throw new ForbiddenException("Bu o'quvchi sizning guruhingizda emas");
    const turns = await this.ds.query(
      `SELECT id, idx, role, text_en, text_uz, corrections, new_words, meta, total_ms, refusal, created_at
         FROM ai_turns WHERE session_id = $1 ORDER BY idx ASC`,
      [id],
    );
    return {
      session: { ...this.row(r), summary: r.summary ?? null, plannedMinutes: Number(r.planned_minutes), correctNow: r.correct_now },
      turns: turns.map((t: any) => ({
        id: t.id,
        idx: Number(t.idx),
        role: t.role,
        en: t.text_en,
        uz: t.text_uz,
        corrections: t.corrections ?? [],
        newWords: t.new_words ?? [],
        // O'quvchi ekranida ko'rgani (2026-12-22): Dino'ning o'zbekcha izohi, so'z kartasi, dars bosqichi
        explainUz: t.meta?.explainUz || null,
        item: t.meta?.item?.word ? t.meta.item : null,
        stage: t.meta?.stage?.id ?? null,
        refusal: !!t.refusal,
        createdAt: t.created_at,
      })),
    };
  }

  private row(r: any) {
    const mood = moodById(r.mood);
    return {
      id: r.id,
      student: {
        id: r.student_id,
        firstName: r.first_name ?? null,
        lastName: r.last_name ?? null,
        username: r.username ?? null,
        avatar: r.avatar_url ?? null,
      },
      mood: r.mood,
      moodName: mood.nameUz,
      moodEmoji: mood.emoji,
      topicType: r.topic_type,
      lessonTitle: r.lesson_name ?? null,
      level: r.level,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      durationSec: Number(r.duration_sec),
      turnsCount: Number(r.turns_count),
      studentWords: Number(r.student_words),
      score: num(r.score),
      coinsAwarded: Number(r.coins_awarded),
      endedReason: r.ended_reason ?? null,
    };
  }

  /** GET /admin/ai/stats?days=30 */
  async stats(daysRaw?: string) {
    const days = Math.min(180, Math.max(1, Number(daysRaw) || 30));
    const since = `(date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent') - interval '${days - 1} days'`;

    const [daily, perStudentDay, latency, totals, top, latencyAll] = await Promise.all([
      this.ds.query(
        `SELECT to_char((s.started_at AT TIME ZONE 'Asia/Tashkent')::date, 'YYYY-MM-DD') AS d,
                COUNT(*)::int AS sessions,
                COUNT(DISTINCT s.student_id)::int AS students,
                COALESCE(SUM(s.duration_sec), 0)::int AS sec,
                COALESCE(SUM(s.turns_count), 0)::int AS turns,
                COALESCE(SUM(s.est_cost_usd), 0)::float AS cost,
                COALESCE(SUM(s.stt_seconds), 0)::float AS stt_sec,
                COALESCE(SUM(s.tts_chars), 0)::int AS tts_chars,
                COALESCE(SUM(s.input_tokens), 0)::bigint AS input_tokens,
                COALESCE(SUM(s.output_tokens), 0)::bigint AS output_tokens,
                COALESCE(SUM(s.cache_read_tokens), 0)::bigint AS cache_read_tokens
           FROM ai_sessions s WHERE s.started_at >= ${since}
          GROUP BY 1 ORDER BY 1 DESC`,
      ),
      // O'quvchi × kun daqiqalari → kun bo'yicha p50 / p95 / max
      this.ds.query(
        `WITH x AS (
           SELECT (started_at AT TIME ZONE 'Asia/Tashkent')::date AS d, student_id, SUM(duration_sec) / 60.0 AS min
             FROM ai_sessions WHERE started_at >= ${since} GROUP BY 1, 2
         )
         SELECT to_char(d, 'YYYY-MM-DD') AS d,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY min) AS p50,
                percentile_cont(0.95) WITHIN GROUP (ORDER BY min) AS p95,
                MAX(min) AS max
           FROM x GROUP BY d`,
      ),
      this.ds.query(
        `SELECT to_char((t.created_at AT TIME ZONE 'Asia/Tashkent')::date, 'YYYY-MM-DD') AS d,
                AVG(t.stt_ms) AS stt, AVG(t.llm_ms) AS llm, AVG(t.tts_ms) AS tts, AVG(t.total_ms) AS total,
                COUNT(*) FILTER (WHERE t.refusal)::int AS refusals
           FROM ai_turns t
          WHERE t.role = 'dino' AND t.stt_ms IS NOT NULL AND t.created_at >= ${since}
          GROUP BY 1`,
      ),
      this.ds.query(
        `WITH x AS (
           SELECT (started_at AT TIME ZONE 'Asia/Tashkent')::date AS d, student_id, SUM(duration_sec) / 60.0 AS min
             FROM ai_sessions WHERE started_at >= ${since} GROUP BY 1, 2
         )
         SELECT (SELECT COUNT(*)::int FROM ai_sessions WHERE started_at >= ${since}) AS sessions,
                (SELECT COUNT(DISTINCT student_id)::int FROM ai_sessions WHERE started_at >= ${since}) AS students,
                (SELECT COALESCE(SUM(duration_sec), 0)::int FROM ai_sessions WHERE started_at >= ${since}) AS sec,
                (SELECT COALESCE(SUM(est_cost_usd), 0)::float FROM ai_sessions WHERE started_at >= ${since}) AS cost,
                (SELECT COUNT(*)::int FROM ai_sessions WHERE started_at >= ${since} AND coins_awarded > 0) AS coin_sessions,
                (SELECT ROUND(AVG(score))::int FROM ai_sessions WHERE started_at >= ${since} AND score IS NOT NULL) AS avg_score,
                (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY min) FROM x) AS p50,
                (SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY min) FROM x) AS p95,
                (SELECT MAX(min) FROM x) AS max`,
      ),
      this.ds.query(
        `SELECT s.student_id, u.first_name, u.last_name, u.username,
                COUNT(*)::int AS sessions, COALESCE(SUM(s.duration_sec), 0)::int AS sec,
                COALESCE(SUM(s.est_cost_usd), 0)::float AS cost
           FROM ai_sessions s JOIN users u ON u.id = s.student_id
          WHERE s.started_at >= ${since}
          GROUP BY s.student_id, u.first_name, u.last_name, u.username
          ORDER BY sec DESC LIMIT 20`,
      ),
      this.ds.query(
        `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY total_ms) AS p50,
                percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms) AS p95,
                AVG(stt_ms) AS stt, AVG(llm_ms) AS llm, AVG(tts_ms) AS tts, AVG(total_ms) AS total,
                COUNT(*)::int AS turns, COUNT(*) FILTER (WHERE refusal)::int AS refusals
           FROM ai_turns WHERE role = 'dino' AND stt_ms IS NOT NULL AND created_at >= ${since}`,
      ),
    ]);

    const pByDay = new Map<string, any>(perStudentDay.map((r: any) => [r.d, r]));
    const latByDay = new Map<string, any>(latency.map((r: any) => [r.d, r]));
    const t = totals[0] ?? {};
    const la = latencyAll[0] ?? {};
    const minutes = Number(t.sec || 0) / 60;

    return {
      days,
      config: {
        enabled: process.env.AI_ENABLED === 'true',
        model: process.env.AI_MODEL?.trim() || 'claude-haiku-5-5',
        // null — kunlik chegara yo'q (2026-12-22: avval statistika)
        safetyCapMinutes: Number(process.env.AI_DAILY_SAFETY_MINUTES) > 0 ? Number(process.env.AI_DAILY_SAFETY_MINUTES) : null,
      },
      totals: {
        sessions: Number(t.sessions || 0),
        students: Number(t.students || 0),
        minutes: round1(minutes),
        costUsd: Math.round(Number(t.cost || 0) * 10000) / 10000,
        costPerMinuteUsd: minutes ? Math.round((Number(t.cost || 0) / minutes) * 10000) / 10000 : null,
        coinSessions: Number(t.coin_sessions || 0),
        avgScore: num(t.avg_score),
        studentDayMinutes: { p50: round1(t.p50), p95: round1(t.p95), max: round1(t.max) },
        latencyMs: {
          stt: num(la.stt) && Math.round(Number(la.stt)),
          llm: num(la.llm) && Math.round(Number(la.llm)),
          tts: num(la.tts) && Math.round(Number(la.tts)),
          total: num(la.total) && Math.round(Number(la.total)),
          p50: num(la.p50) && Math.round(Number(la.p50)),
          p95: num(la.p95) && Math.round(Number(la.p95)),
        },
        turns: Number(la.turns || 0),
        refusals: Number(la.refusals || 0),
      },
      daily: daily.map((r: any) => {
        const p = pByDay.get(r.d);
        const l = latByDay.get(r.d);
        return {
          date: r.d,
          sessions: Number(r.sessions),
          students: Number(r.students),
          minutes: round1(Number(r.sec) / 60),
          turns: Number(r.turns),
          costUsd: Math.round(Number(r.cost) * 10000) / 10000,
          sttMinutes: round1(Number(r.stt_sec) / 60),
          ttsChars: Number(r.tts_chars),
          inputTokens: Number(r.input_tokens),
          outputTokens: Number(r.output_tokens),
          cacheReadTokens: Number(r.cache_read_tokens),
          studentDayMinutes: { p50: round1(p?.p50), p95: round1(p?.p95), max: round1(p?.max) },
          latencyMs: l
            ? {
                stt: Math.round(Number(l.stt) || 0),
                llm: Math.round(Number(l.llm) || 0),
                tts: Math.round(Number(l.tts) || 0),
                total: Math.round(Number(l.total) || 0),
              }
            : null,
          refusals: Number(l?.refusals ?? 0),
        };
      }),
      topStudents: top.map((r: any) => ({
        id: r.student_id,
        name: [r.first_name, r.last_name].filter(Boolean).join(' ') || r.username || '—',
        sessions: Number(r.sessions),
        minutes: round1(Number(r.sec) / 60),
        costUsd: Math.round(Number(r.cost) * 10000) / 10000,
      })),
    };
  }
}
