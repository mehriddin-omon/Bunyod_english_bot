import {
  applyAnswer,
  MemoryFields,
  strengthPct,
  tashkentDay,
  wordMemory,
} from './vocab-memory';

const empty = (): MemoryFields => ({
  fsrsStability: null,
  fsrsDifficulty: null,
  fsrsLastAt: null,
  fsrsLastGrade: null,
  nextReviewAt: null,
  srsStep: 0,
});
/** Toshkent vaqti bo'yicha sana: '2026-12-20 06:40' */
const tk = (s: string) => new Date(s.replace(' ', 'T') + ':00+05:00');

describe("so'z xotirasi qoidalari", () => {
  it("Mehriddin misoli: bir kunda 5 xato + 5 to'g'ri — faqat birinchi javob baholanadi", () => {
    const p = empty();
    const graded: boolean[] = [];
    for (let i = 0; i < 5; i++)
      graded.push(applyAnswer(p, false, tk(`2026-12-20 06:${10 + i}`)).graded);
    for (let i = 0; i < 5; i++)
      graded.push(applyAnswer(p, true, tk(`2026-12-20 06:${20 + i}`)).graded);
    expect(graded).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(p.fsrsStability).toBeCloseTo(0.212, 6);
    const m = wordMemory(p, tk('2026-12-20 07:00'));
    expect(m.label).toBe('hard');
    expect(m.fresh).toBe(true);

    // ertasi kuni birinchi javob to'g'ri
    expect(applyAnswer(p, true, tk('2026-12-21 08:00')).graded).toBe(true);
    const m2 = wordMemory(p, tk('2026-12-21 08:01'));
    expect(m2.pct).toBe(31);
    expect(m2.label).toBe('learning');
    expect(m2.fresh).toBe(false);
  });

  it("kun chegarasi — Toshkent vaqti bo'yicha", () => {
    const p = empty();
    expect(applyAnswer(p, true, tk('2026-12-20 23:59')).graded).toBe(true);
    expect(applyAnswer(p, true, tk('2026-12-21 00:01')).graded).toBe(true);
    // UTC bo'yicha bir kun, Toshkentda ikki kun
    expect(tashkentDay(tk('2026-12-20 23:59'))).not.toBe(
      tashkentDay(tk('2026-12-21 00:01')),
    );
  });

  it('keyingi takror 60 kundan oshmaydi, srs_step S dan', () => {
    const p = empty();
    let t = tk('2026-01-01 09:00');
    for (let i = 0; i < 8; i++) {
      applyAnswer(p, true, t);
      const gap = Math.round(
        (p.nextReviewAt!.getTime() - t.getTime()) / 86_400_000,
      );
      expect(gap).toBeGreaterThanOrEqual(1);
      expect(gap).toBeLessThanOrEqual(60);
      t = p.nextReviewAt!;
    }
    expect(p.srsStep).toBe(4);
  });

  it('mustahkamlik foizi', () => {
    expect([0.5, 1, 3, 7, 14, 21, 30, 400].map(strengthPct)).toEqual([
      12, 20, 40, 61, 79, 90, 100, 100,
    ]);
    expect(strengthPct(null)).toBeNull();
  });

  it('yorliqlar: yangi, takror vaqti, bilaman', () => {
    expect(wordMemory(undefined).label).toBe('new');
    const p = empty();
    let t = tk('2026-01-01 09:00');
    for (let i = 0; i < 4; i++) {
      applyAnswer(p, true, t);
      t = p.nextReviewAt!;
    }
    const justAfter = new Date(p.fsrsLastAt!.getTime() + 60_000);
    expect(wordMemory(p, justAfter).label).toBe('known');
    const atDue = new Date(p.nextReviewAt!.getTime() + 60_000);
    expect(wordMemory(p, atDue).label).toBe('due');
  });
});
