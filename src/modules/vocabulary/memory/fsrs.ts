/**
 * FSRS-6 (Free Spaced Repetition Scheduler) — so'z xotirasi modeli (2026-12-20, Mehriddin qarori).
 *
 * Formulalar `ts-fsrs` 6.0.1 (open-spaced-repetition, MIT) dagi `FSRS6Algorithm` dan aynan ko'chirilgan.
 * Kutubxonaning o'zi ulanmagan: 6.x Node 24+ talab qiladi. To'g'riligi `fsrs.spec.ts` da kutubxona
 * hisoblagan namunaviy qiymatlar (`fsrs.golden.json`) bilan tekshiriladi — formulaga tegsangiz test yiqiladi.
 *
 * Tushunchalar:
 *  - S (stability, kun)  — eslash ehtimoli 90% ga tushguncha o'tadigan vaqt;
 *  - D (difficulty, 1–10) — so'zning shu o'quvchi uchun qiyinligi;
 *  - R (retrievability)   — hozir eslash ehtimoli, S va o'tgan vaqtdan hisoblanadi (saqlanmaydi).
 * Baho (grade): 1 Again (xato) · 2 Hard · 3 Good (to'g'ri) · 4 Easy. Bizda faqat 1 va 3 ishlatiladi.
 */

export type FsrsGrade = 1 | 2 | 3 | 4;
export const GRADE_AGAIN: FsrsGrade = 1;
export const GRADE_GOOD: FsrsGrade = 3;

export interface FsrsState {
  stability: number;
  difficulty: number;
}

/** FSRS-6 standart koeffitsiyentlari (ts-fsrs 6.0.1 `FSRS6_DEFAULT_WEIGHTS`) */
export const FSRS6_DEFAULT_WEIGHTS: readonly number[] = Object.freeze([
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666,
  0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658,
  0.1542,
]);

const S_MIN = 0.001;
const S_MAX = 36500;
const D_MIN = 1;
const D_MAX = 10;

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(Math.max(v, lo), hi);
/** ts-fsrs `roundTo(x, 8)` bilan bir xil — natijalar bitma-bit mos kelishi uchun */
const round8 = (v: number) => {
  const f = 1e8;
  return Math.round(v * f) / f;
};

export class Fsrs {
  private readonly w: readonly number[];
  /** R formulasi koeffitsiyentlari — SQL nusxasi (`vocab-fsrs.sql.ts`) ham shulardan yasaladi */
  readonly decay: number;
  readonly factor: number;

  constructor(weights: readonly number[] = FSRS6_DEFAULT_WEIGHTS) {
    if (weights.length !== 21)
      throw new Error(
        `FSRS-6 uchun 21 ta koeffitsiyent kerak, berildi: ${weights.length}`,
      );
    this.w = weights;
    this.decay = -weights[20];
    this.factor = round8(
      Math.exp(Math.pow(this.decay, -1) * Math.log(0.9)) - 1,
    );
  }

  /** R: `elapsedDays` kun o'tgach eslash ehtimoli (0–1) */
  retrievability(elapsedDays: number, stability: number): number {
    if (stability <= 0) return 0;
    return round8(
      Math.pow(
        1 + (this.factor * Math.max(0, elapsedDays)) / stability,
        this.decay,
      ),
    );
  }

  /** R `retention` ga tushadigan kun (kamida 1, ko'pi bilan `maxDays`) */
  nextInterval(stability: number, retention: number, maxDays: number): number {
    if (!(retention > 0 && retention <= 1))
      throw new Error("retention (0, 1] oralig'ida bo'lishi kerak");
    const days = Math.round(
      (stability / this.factor) * (Math.pow(retention, 1 / this.decay) - 1),
    );
    return clamp(days, 1, Math.max(1, maxDays));
  }

  /**
   * Yangi holat. `state` null — birinchi baho. `elapsedDays` — oldingi bahodan beri o'tgan kun
   * (butun kun, 0 = shu kunning o'zi).
   */
  next(
    state: FsrsState | null,
    elapsedDays: number,
    grade: FsrsGrade,
  ): FsrsState {
    if (elapsedDays < 0) throw new Error(`elapsedDays manfiy: ${elapsedDays}`);
    if (!state || (state.stability === 0 && state.difficulty === 0)) {
      return {
        difficulty: clamp(this.initDifficulty(grade), D_MIN, D_MAX),
        stability: this.initStability(grade),
      };
    }
    const d = clamp(state.difficulty, D_MIN, D_MAX);
    const s = Math.max(state.stability, S_MIN);
    const r = this.retrievability(elapsedDays, s);
    let newS: number;
    if (elapsedDays === 0) {
      newS = this.shortTermStability(s, grade);
    } else if (grade === GRADE_AGAIN) {
      const afterFail = this.forgetStability(d, s, r);
      const nextSMin = s / Math.exp(this.w[17] * this.w[18]);
      newS = clamp(round8(nextSMin), S_MIN, afterFail);
    } else {
      newS = this.recallStability(d, s, r, grade);
    }
    return { difficulty: this.nextDifficulty(d, grade), stability: newS };
  }

  private initStability(g: FsrsGrade): number {
    return clamp(this.w[g - 1], S_MIN, S_MAX);
  }

  /** Birinchi bahodagi qiyinlik (bazadagi eski holatni tiklashda ham ishlatiladi) */
  initDifficulty(g: FsrsGrade): number {
    return round8(this.w[4] - Math.exp((g - 1) * this.w[5]) + 1);
  }

  private nextDifficulty(d: number, g: FsrsGrade): number {
    const deltaD = -this.w[6] * (g - 3);
    const nextD = d + round8((deltaD * (10 - d)) / 9);
    // o'rtacha qiymatga qaytish: Easy boshlang'ich qiyinligi tomon
    const reverted = round8(
      this.w[7] * this.initDifficulty(4) + (1 - this.w[7]) * nextD,
    );
    return clamp(reverted, D_MIN, D_MAX);
  }

  private recallStability(
    d: number,
    s: number,
    r: number,
    g: FsrsGrade,
  ): number {
    const w = this.w;
    const hardPenalty = g === 2 ? w[15] : 1;
    const easyBonus = g === 4 ? w[16] : 1;
    const v =
      s *
      (1 +
        Math.exp(w[8]) *
          (11 - d) *
          Math.pow(s, -w[9]) *
          (Math.exp((1 - r) * w[10]) - 1) *
          hardPenalty *
          easyBonus);
    return round8(clamp(v, S_MIN, S_MAX));
  }

  private forgetStability(d: number, s: number, r: number): number {
    const w = this.w;
    const v =
      w[11] *
      Math.pow(d, -w[12]) *
      (Math.pow(s + 1, w[13]) - 1) *
      Math.exp((1 - r) * w[14]);
    return round8(clamp(v, S_MIN, S_MAX));
  }

  private shortTermStability(s: number, g: FsrsGrade): number {
    const w = this.w;
    const sinc = Math.pow(s, -w[19]) * Math.exp(w[17] * (g - 3 + w[18]));
    const masked = g >= 2 ? Math.max(sinc, 1) : sinc;
    return round8(clamp(s * masked, S_MIN, S_MAX));
  }
}

export const fsrs = new Fsrs();
