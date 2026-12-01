/**
 * O'QUVCHI KO'NIKMALARI (Grammar, Reading, Listening, Speaking, Writing, Lug'at) — YAGONA hisob (2026-11-22).
 *
 * Ishlatiladi:
 *   - teacher panel: `monitoring.service.ts` → getStudentMonitoring (o'quvchi sahifasi «Ko'nikmalar»);
 *   - ilova: `statistics.service.ts` → GET /stats/my (Bosh sahifa «Ko'nikmalar» kartasi).
 * Ikkalasi shu fayldan o'qiydi — foizlar doim bir xil chiqadi.
 *
 * Har bo'lim — barcha darslar bo'yicha o'rtacha (faqat shu bo'lim ishlangan darslar), dars ichidagi
 * bo'lim kartasi formulasi bilan (`lesson-score.ts`):
 *   Grammar   — statik mashqlarning eng yaxshi foizi (`exercise_results`) + teacher grammatika bloki
 *   Reading   — ilova ichidagi `lessonN:reading:*`, bo'lmasa eski `lesson_progress.reading_score`
 *   Listening — ilova ichidagi `lessonN:listening:*`, bo'lmasa eski `lesson_progress.listening_score`
 *   Speaking  — `lesson_progress.speaking_score` o'rtachasi
 *   Writing   — baholangan writing topshiriqlari (`assignment_submissions`)
 *   Lug'at    — har dars: mustahkam so'z / darsdagi so'z (faqat lug'ati ishlangan darslar)
 * Ma'lumot yo'q bo'lim — `pct: null` (0 EMAS): ilova «—» ko'rsatadi.
 */
import type { DataSource } from 'typeorm';
import { ExerciseBest, grammarSectionScore, staticSectionScore, vocabularyPercent } from './lesson-score';

export type SkillKey = 'grammar' | 'reading' | 'listening' | 'speaking' | 'writing' | 'vocabulary';

export interface SkillItem {
  key: SkillKey;
  label: string;
  pct: number | null;
  note: string | null;
}

/** Grammatika/Reading/Listening: statik mashqlarning eng yaxshi foizi + bazadagi bo'lim bloklari */
export const SKILL_EXERCISE_SQL = `SELECT lesson_id::text, exercise_key, MAX(percent)::float AS best, NULL::int AS block_score,
                NULL::int AS listening_block, NULL::int AS reading_block
           FROM exercise_results
          WHERE user_id = $1
          GROUP BY lesson_id, exercise_key
         UNION ALL
         SELECT lesson_id::text, NULL, NULL, grammar_score, listening_score, reading_score
           FROM lesson_progress
          WHERE user_id = $1
            AND (grammar_score IS NOT NULL OR listening_score IS NOT NULL OR reading_score IS NOT NULL)`;

/** Lug'at: lug'ati ishlangan har dars — jami so'z va mustahkam so'z */
export const SKILL_VOCAB_SQL = `WITH words AS (
           SELECT src.lesson_id, r.id AS pair_id
             FROM vocabulary_relations r
             JOIN vocabularys src ON src.id = r.vocabulary_id AND src.lang = 'en'
            WHERE src.lesson_id IS NOT NULL AND vocab_visible($1, src.lesson_id, src.set_no)
         ), touched AS (
           SELECT lesson_id FROM vocabulary_stage_progress WHERE user_id = $1
           UNION
           SELECT lesson_id FROM vocabulary_coin_tests WHERE user_id = $1
           UNION
           SELECT w.lesson_id
             FROM user_vocabulary_progress uvp
             JOIN words w ON w.pair_id = uvp.pair_id
            WHERE uvp.user_id = $1 AND (uvp.attempts > 0 OR uvp.status <> 'new')
         )
         SELECT w.lesson_id,
                count(*)::int AS total,
                count(uvp.id) FILTER (WHERE uvp.status = 'mastered')::int AS mastered
           FROM words w
           JOIN touched t ON t.lesson_id = w.lesson_id
      LEFT JOIN user_vocabulary_progress uvp ON uvp.pair_id = w.pair_id AND uvp.user_id = $1
          GROUP BY w.lesson_id`;

/**
 * Writing — baholangan ishlar o'rtachasi: darsdagi Writing ishlari (`writing_submissions`, 2026-11)
 * va writing turidagi uyga vazifalar (`assignment_submissions`)
 */
export const SKILL_WRITING_SQL = `SELECT avg(x.pct) AS pct, count(*)::int AS graded FROM (
           SELECT s.score::float / NULLIF(a.max_score, 0) * 100 AS pct
             FROM assignment_submissions s
             JOIN assignments a ON a.id = s.assignment_id
            WHERE s.student_id = $1 AND a.type = 'writing' AND s.score IS NOT NULL
           UNION ALL
           SELECT ws.percent::float AS pct
             FROM writing_submissions ws
            WHERE ws.user_id = $1 AND ws.status = 'graded' AND ws.percent IS NOT NULL
         ) x`;

/** Speaking — `lesson_progress.speaking_score` o'rtachasi */
export const SKILL_SPEAKING_SQL = `SELECT avg(lp.speaking_score) AS speaking, count(lp.speaking_score)::int AS speaking_n
           FROM lesson_progress lp
          WHERE lp.user_id = $1`;

export interface SkillRows {
  exerciseRows: any[];
  vocabRows: any[];
  writing?: { pct: unknown; graded: number } | null;
  speaking?: { speaking: unknown; speaking_n: number } | null;
}

const roundOrNull = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
};
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const lessonsNote = (n: number) => (n ? `${n} ta dars` : null);

/**
 * So'rov natijalaridan ko'nikmalar + monitoringga kerak oraliq ma'lumot
 * (dars bo'yicha grammatika natijalari va lug'at foizi — «Mavzular» jadvali uchun).
 */
export function buildSkills(rows: SkillRows) {
  const byLesson = new Map<
    string,
    { bests: ExerciseBest[]; block: number | null; listeningBlock: number | null; readingBlock: number | null }
  >();
  for (const r of rows.exerciseRows) {
    const g = byLesson.get(r.lesson_id) ?? { bests: [], block: null, listeningBlock: null, readingBlock: null };
    if (r.exercise_key) g.bests.push({ exerciseKey: r.exercise_key, best: Number(r.best) });
    else {
      g.block = r.block_score == null ? null : Number(r.block_score);
      g.listeningBlock = r.listening_block == null ? null : Number(r.listening_block);
      g.readingBlock = r.reading_block == null ? null : Number(r.reading_block);
    }
    byLesson.set(r.lesson_id, g);
  }
  const lessons = [...byLesson.values()];
  const grammarPcts = lessons
    .map((g) => grammarSectionScore({ exerciseBests: g.bests, grammarScore: g.block }))
    .filter((v): v is number => v != null);
  const listeningPcts = lessons
    .map((g) => staticSectionScore({ exerciseBests: g.bests }, 'listening') ?? g.listeningBlock)
    .filter((v): v is number => v != null);
  const readingPcts = lessons
    .map((g) => staticSectionScore({ exerciseBests: g.bests }, 'reading') ?? g.readingBlock)
    .filter((v): v is number => v != null);

  const vocabPcts = rows.vocabRows
    .map((r) => vocabularyPercent(r.mastered, r.total, true))
    .filter((v): v is number => v != null);
  const vocabPctByLesson = new Map<string, number | null>(
    rows.vocabRows.map((r) => [r.lesson_id, vocabularyPercent(r.mastered, r.total, true)]),
  );
  const vocabWords = rows.vocabRows.reduce((n, r) => n + Number(r.total), 0);
  const vocabMastered = rows.vocabRows.reduce((n, r) => n + Number(r.mastered), 0);

  const w = rows.writing;
  const sp = rows.speaking;
  const skills: SkillItem[] = [
    { key: 'grammar', label: 'Grammar', pct: avg(grammarPcts), note: lessonsNote(grammarPcts.length) },
    { key: 'reading', label: 'Reading', pct: avg(readingPcts), note: lessonsNote(readingPcts.length) },
    { key: 'listening', label: 'Listening', pct: avg(listeningPcts), note: lessonsNote(listeningPcts.length) },
    { key: 'speaking', label: 'Speaking', pct: roundOrNull(sp?.speaking), note: lessonsNote(sp?.speaking_n ?? 0) },
    {
      key: 'writing',
      label: 'Writing',
      pct: w?.graded ? roundOrNull(w.pct) : null,
      note: w?.graded ? `${w.graded} ta ish` : "baholangan ish yo'q",
    },
    {
      key: 'vocabulary',
      label: "Lug'at",
      // Mustahkam so'zlar ulushi (har dars bo'yicha, keyin o'rtacha) — «mustahkam» coinli sinovda beriladi
      pct: avg(vocabPcts),
      note: vocabWords ? `${vocabMastered}/${vocabWords} so'z mustahkam` : null,
    },
  ];
  return { skills, byLesson, vocabPctByLesson, vocabWords, vocabMastered };
}

/** To'rtta so'rovni bajarib, ko'nikmalarni qaytaradi (GET /stats/my uchun) */
export async function loadStudentSkills(ds: DataSource, userId: string) {
  const [exerciseRows, vocabRows, [writing], [speaking]] = await Promise.all([
    ds.query(SKILL_EXERCISE_SQL, [userId]),
    ds.query(SKILL_VOCAB_SQL, [userId]),
    ds.query(SKILL_WRITING_SQL, [userId]),
    ds.query(SKILL_SPEAKING_SQL, [userId]),
  ]);
  return buildSkills({ exerciseRows, vocabRows, writing, speaking });
}
