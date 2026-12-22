import { fsrs, GRADE_AGAIN, GRADE_GOOD } from './fsrs';

/**
 * SO'Z XOTIRASI QOIDALARI (2026-12-20, Mehriddin qarori; loyiha: «Lug'at: FSRS asosidagi yodlanganlik va takror»).
 *
 * Bu fayl — so'z foizi, «Qiyin», «Bilaman», keyingi takror sanasining YAGONA manbai.
 * Ilova, teacher panel va boshqa servislar bularni o'zi hisoblamaydi — `wordMemory()` natijasini oladi.
 *
 *  1. Kuniga BITTA baho (Toshkent kuni): so'zning shu kundagi BIRINCHI javobi xotirani tekshiradi va
 *     FSRS ga boradi. Qolganlari mashq — faqat urinish/xato hisoblagichi va logga yoziladi.
 *     Sababi: Testlash bitta so'zni sessiyada 3–6 marta so'raydi; har javob baholansa ketma-ket xatolar
 *     D ni ~10 ga olib boradi va FSRS da u deyarli qaytmaydi (so'z abadiy «qiyin» qolardi).
 *  2. To'g'ri = Good, xato = Again. Hard ishlatilmaydi (D ni asossiz oshiradi). Rejim bahoga ta'sir qilmaydi.
 *  3. Keyingi takror — R 85% ga tushadigan kun, ko'pi bilan 60 kun.
 *  4. «Mustahkam» status (coinli sinov) va dars 85% sharti bu yerda EMAS — ular o'zgarmagan.
 */
export const MEMORY_RULES = {
  /** maqsadli eslash ehtimoli */
  retention: 0.85,
  /** eng uzoq takror oralig'i (kurs ~7 oy — so'z kamida 3 marta qaytsin) */
  maxIntervalDays: 60,
  /** hozirgi R shundan past — «Qiyin» */
  hardRecallBelow: 0.7,
  /** mustahkamlik shundan yuqori va R ≥ retention — «Bilaman» */
  knownPct: 80,
  /** mustahkamlik 100% bo'ladigan S (kun) */
  fullStrengthDays: 30,
  /** O'zbekiston vaqti (UTC+5) — kun chegarasi */
  tzOffsetMin: 300,
} as const;

const DAY_MS = 86_400_000;
const TZ_MS = MEMORY_RULES.tzOffsetMin * 60_000;

/** Toshkent kunining tartib raqami (1970-01-01 dan) */
export function tashkentDay(d: Date): number {
  return Math.floor((d.getTime() + TZ_MS) / DAY_MS);
}

/** `user_vocabulary_progress` ning xotiraga oid maydonlari */
export interface MemoryFields {
  fsrsStability: number | null;
  fsrsDifficulty: number | null;
  fsrsLastAt: Date | null;
  fsrsLastGrade: number | null;
  nextReviewAt: Date | null;
  srsStep: number;
}

/**
 * Eski ilova uchun `srs_step` (1/3/7/30 kun pog'onasi): S dan hisoblanadi.
 * 4 = «uzoq xotira» (eski ilova «→ uzoq xotiraga» deb yozadi), lekin next_review_at endi doim to'la.
 */
export function stepFromStability(s: number): number {
  if (s < 2) return 0;
  if (s < 5) return 1;
  if (s < 14) return 2;
  if (s < 45) return 3;
  return 4;
}

/** Mustahkamlik foizi: 1 kun → 20%, 7 → 61%, 14 → 79%, 21 → 90%, 30+ → 100% */
export function strengthPct(
  stability: number | null | undefined,
): number | null {
  if (stability == null || !(stability >= 0)) return null;
  const v =
    (100 * Math.log(1 + stability)) /
    Math.log(1 + MEMORY_RULES.fullStrengthDays);
  return Math.max(0, Math.min(100, Math.round(v)));
}

/**
 * Javobni so'z holatiga yozadi (joyida o'zgartiradi). `graded` — shu javob kunning baholangan javobimi
 * (logga `graded` bo'lib yoziladi, `recall_*` hisoblagichlari faqat shunda oshadi).
 */
export function applyAnswer(
  p: MemoryFields,
  correct: boolean,
  now: Date,
): { graded: boolean } {
  const today = tashkentDay(now);
  if (p.fsrsLastAt && tashkentDay(new Date(p.fsrsLastAt)) >= today)
    return { graded: false };

  const prev =
    p.fsrsStability != null && p.fsrsDifficulty != null
      ? {
          stability: Number(p.fsrsStability),
          difficulty: Number(p.fsrsDifficulty),
        }
      : null;
  const elapsed =
    prev && p.fsrsLastAt
      ? Math.max(0, today - tashkentDay(new Date(p.fsrsLastAt)))
      : 0;
  const grade = correct ? GRADE_GOOD : GRADE_AGAIN;
  const next = fsrs.next(prev, elapsed, grade);

  p.fsrsStability = next.stability;
  p.fsrsDifficulty = next.difficulty;
  p.fsrsLastAt = now;
  p.fsrsLastGrade = grade;
  const days = fsrs.nextInterval(
    next.stability,
    MEMORY_RULES.retention,
    MEMORY_RULES.maxIntervalDays,
  );
  p.nextReviewAt = new Date(now.getTime() + days * DAY_MS);
  p.srsStep = stepFromStability(next.stability);
  return { graded: true };
}

export type MemoryLabel = 'new' | 'hard' | 'due' | 'known' | 'learning';

/** Ilova va panelga boradigan tayyor ko'rinish */
export interface WordMemory {
  /** mustahkamlik 0–100; hali baholanmagan — null */
  pct: number | null;
  label: MemoryLabel;
  /** bugun birinchi marta baholangan va S < 1 kun — halqada foiz o'rniga «Bugun» */
  fresh: boolean;
  stabilityDays: number | null;
  /** hozirgi eslash ehtimoli 0–1 */
  recallNow: number | null;
  nextReviewAt: string | null;
  lastGradedAt: string | null;
  lastGrade: 'good' | 'again' | null;
}

export function wordMemory(
  p: Partial<MemoryFields> | null | undefined,
  now = new Date(),
): WordMemory {
  const s = p?.fsrsStability != null ? Number(p.fsrsStability) : null;
  const last = p?.fsrsLastAt ? new Date(p.fsrsLastAt) : null;
  if (s == null || !last) {
    return {
      pct: null,
      label: 'new',
      fresh: false,
      stabilityDays: null,
      recallNow: null,
      nextReviewAt: p?.nextReviewAt
        ? new Date(p.nextReviewAt).toISOString()
        : null,
      lastGradedAt: null,
      lastGrade: null,
    };
  }
  const elapsed = Math.max(0, (now.getTime() - last.getTime()) / DAY_MS);
  const recall = fsrs.retrievability(elapsed, s);
  const pct = strengthPct(s);
  const lastGrade =
    p?.fsrsLastGrade === GRADE_AGAIN
      ? 'again'
      : p?.fsrsLastGrade != null
        ? 'good'
        : null;
  const next = p?.nextReviewAt ? new Date(p.nextReviewAt) : null;

  let label: MemoryLabel;
  if (lastGrade === 'again' || recall < MEMORY_RULES.hardRecallBelow)
    label = 'hard';
  else if (next && next.getTime() <= now.getTime()) label = 'due';
  else if (
    (pct ?? 0) >= MEMORY_RULES.knownPct &&
    recall >= MEMORY_RULES.retention
  )
    label = 'known';
  else label = 'learning';

  return {
    pct,
    label,
    fresh: s < 1 && tashkentDay(last) === tashkentDay(now),
    stabilityDays: Math.round(s * 10) / 10,
    recallNow: Math.round(recall * 100) / 100,
    nextReviewAt: next ? next.toISOString() : null,
    lastGradedAt: last.toISOString(),
    lastGrade,
  };
}
