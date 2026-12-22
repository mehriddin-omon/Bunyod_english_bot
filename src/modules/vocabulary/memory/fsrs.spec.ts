import { readFileSync } from 'fs';
import { join } from 'path';
import { Fsrs, FsrsGrade, FsrsState } from './fsrs';

/**
 * `fsrs.golden.json` — ts-fsrs 6.0.1 (`FSRS6Algorithm`, standart vaznlar) hisoblagan qiymatlar:
 * 60 ta tasodifiy baho ketma-ketligi. Bizning nusxa ular bilan aynan mos kelishi shart.
 */
type Step = {
  grade: FsrsGrade;
  elapsedDays: number;
  stability: number;
  difficulty: number;
  r10: number;
  interval85: number;
};
const golden = JSON.parse(
  readFileSync(join(__dirname, 'fsrs.golden.json'), 'utf8'),
) as { sequences: Step[][] };

describe('FSRS-6 (ts-fsrs 6.0.1 bilan moslik)', () => {
  const f = new Fsrs();

  it('golden ketma-ketliklar', () => {
    let checked = 0;
    for (const seq of golden.sequences) {
      let st: FsrsState | null = null;
      for (const step of seq) {
        st = f.next(st, step.elapsedDays, step.grade);
        expect(st.stability).toBeCloseTo(step.stability, 6);
        expect(st.difficulty).toBeCloseTo(step.difficulty, 6);
        expect(f.retrievability(10, st.stability)).toBeCloseTo(step.r10, 6);
        expect(f.nextInterval(st.stability, 0.85, 36500)).toBe(step.interval85);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('eng uzoq oraliq chegarasi', () => {
    expect(f.nextInterval(500, 0.85, 60)).toBe(60);
    expect(f.nextInterval(0.01, 0.85, 60)).toBe(1);
  });
});
