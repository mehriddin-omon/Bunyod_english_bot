import {
  examQuestions,
  isTaskReady,
  sanitizeHint,
  sanitizeParts,
  sanitizeQuestions,
  sanitizeSample,
  toAppSpeaking,
} from './speaking-task';

describe('speaking-task', () => {
  it("savollar: bo'shlari tashlanadi, raqam 1..n", () => {
    expect(
      sanitizeQuestions([{ q: ' Do you work? ', starters: ['I work at…', ''] }, { q: '' }, { q: 'Is it big?' }]),
    ).toEqual([
      { no: 1, q: 'Do you work?', starters: ['I work at…'] },
      { no: 2, q: 'Is it big?' },
    ]);
    expect(sanitizeQuestions(null)).toEqual([]);
    expect(sanitizeQuestions(Array.from({ length: 40 }, (_, i) => ({ q: `Q${i}` }))).length).toBe(30);
  });

  it("eslatma: noma'lum ohang → affirm, bo'sh → null", () => {
    expect(sanitizeHint({ label: 'PRESENT', chips: [{ tone: 'x', text: '+ I do' }] })).toEqual({
      label: 'PRESENT',
      chips: [{ tone: 'affirm', text: '+ I do' }],
    });
    expect(sanitizeHint({ label: '', chips: [] })).toBeNull();
  });

  it('namuna matn', () => {
    expect(sanitizeSample({ title: 'My day', paragraphs: ['', 'I get up.'] })).toEqual({ title: 'My day', paragraphs: ['I get up.'] });
    expect(sanitizeSample({ paragraphs: [] })).toBeNull();
  });

  it('tayyorlik va ilova shakli', () => {
    const t = {
      id: '11111111-1111-1111-1111-111111111111',
      title: '',
      kind: 'questions',
      instructions: null,
      questions: [{ no: 1, q: 'Hi?' }],
      hint: null,
      sample: null,
      maxSec: 45,
      minWords: 2,
    } as any;
    expect(isTaskReady(t)).toBe(true);
    expect(isTaskReady({ ...t, questions: [] })).toBe(false);
    expect(isTaskReady({ ...t, kind: 'monologue', questions: [{ no: 1, q: 'a' }, { no: 2, q: 'b' }] })).toBe(false);
    expect(toAppSpeaking(t)).toMatchObject({ key: `task:${t.id}`, title: 'Speaking', kind: 'questions', maxSec: 45 });
  });

  describe('imtihon formati (Part 1.1 / 1.2 / 2 / 3)', () => {
    const raw = [
      { type: 'p3', statement: ' Citizens should carry guns. ', forPoints: ['Protect', ''], againstPoints: ['Crime'] },
      { type: 'p1_1', questions: ['Tell me about your friend.', '', 'Your country?', 'Free time?'] },
      { type: 'p1_1', questions: ['takror — tashlanadi'] },
      { type: 'xx', questions: ['?'] },
      { type: 'p2', questions: ['A?', 'B?', 'C?'], images: ['/uploads/images/a.jpg', 'http://evil/x.jpg', '/uploads/../x'] },
      { type: 'p1_2', questions: ['What do you see?'], images: ['/uploads/images/1.jpg', '/uploads/images/2.jpg', '/uploads/images/3.jpg'] },
    ];

    it("tartib, takror tur, rasm va standart vaqtlar", () => {
      const parts = sanitizeParts(raw);
      expect(parts.map((p) => p.type)).toEqual(['p1_1', 'p1_2', 'p2', 'p3']);
      expect(parts[0]).toMatchObject({ questions: ['Tell me about your friend.', 'Your country?', 'Free time?'], prepSec: 0, answerSec: 30, images: [] });
      expect(parts[1].images).toEqual(['/uploads/images/1.jpg', '/uploads/images/2.jpg']);
      expect(parts[2]).toMatchObject({ images: ['/uploads/images/a.jpg'], prepSec: 60, answerSec: 120 });
      expect(parts[3]).toMatchObject({ statement: 'Citizens should carry guns.', forPoints: ['Protect'], againstPoints: ['Crime'], questions: [] });
      expect(sanitizeParts([{ type: 'p2', prepSec: 9999, answerSec: 1 }])[0]).toMatchObject({ prepSec: 300, answerSec: 15 });
      expect(sanitizeParts([{ type: 'p1_1', questions: Array.from({ length: 12 }, (_, i) => `Q${i}`) }])[0].questions.length).toBe(10);
    });

    it("savollar yoyiladi: p1 — har biri, p2 — birga, p3 — fikr", () => {
      const qs = examQuestions(sanitizeParts(raw));
      expect(qs).toEqual([
        { no: 1, q: 'Tell me about your friend.', part: 'p1_1' },
        { no: 2, q: 'Your country?', part: 'p1_1' },
        { no: 3, q: 'Free time?', part: 'p1_1' },
        { no: 4, q: 'What do you see?', part: 'p1_2' },
        { no: 5, q: 'A?\nB?\nC?', part: 'p2' },
        { no: 6, q: 'Citizens should carry guns.', part: 'p3' },
      ]);
    });

    it("tayyorlik: bo'sh Part o'quvchiga chiqmaydi", () => {
      const parts = sanitizeParts([{ type: 'p3', statement: '' }, { type: 'p1_1', questions: ['Hi?'] }]);
      const t = { id: '11111111-1111-1111-1111-111111111111', title: '', kind: 'exam', instructions: null,
        questions: examQuestions(parts), parts, hint: null, sample: null, maxSec: 30, minWords: 0 } as any;
      expect(isTaskReady(t)).toBe(true);
      expect(toAppSpeaking(t).parts?.map((p: any) => p.type)).toEqual(['p1_1']);
      expect(isTaskReady({ ...t, parts: [parts[0]], questions: [] })).toBe(false);
      // A (standart) — yozishsiz, B — avval yozadi
      expect(toAppSpeaking(t).writeFirst).toBe(false);
      expect(toAppSpeaking({ ...t, writeFirst: true }).writeFirst).toBe(true);
    });
  });
});
