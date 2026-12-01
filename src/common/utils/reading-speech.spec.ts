import { readingSpeechText, readingTtsOn } from './exercise-templates';

describe('readingSpeechText', () => {
  it("R1: bo'sh joy o'rnida birinchi javob, oxirida tail", () => {
    const text = readingSpeechText(
      'fill_in_blank',
      { v: 1, layout: 'text', preset: 'reading.text_gaps', tail: ' sound.' },
      [
        { itemText: 'These ____', correctAnswer: 'noises', meta: { gaps: [['noises']] } },
        { itemText: ' are guesses. The ____', correctAnswer: 'tweeting', meta: { gaps: [['tweeting', 'tweet']] } },
      ],
    );
    expect(text).toBe('These noises are guesses. The tweeting sound.');
  });

  it("R2/R3: har element alohida abzats; boshqa bo'lim qolibi — bo'sh", () => {
    const items = [{ itemText: 'Text A.', correctAnswer: 'A' }, { itemText: 'Text B.', correctAnswer: 'B' }];
    expect(readingSpeechText('matching', { v: 1, preset: 'reading.headings' }, items)).toBe('Text A.\nText B.');
    expect(readingSpeechText('matching', { v: 1, preset: 'grammar.columns' }, items)).toBe('');
  });

  it("standart O'CHIQ — faqat tts: true bo'lsa yoqiq", () => {
    expect(readingTtsOn('fill_in_blank', { v: 1 })).toBe(false);
    expect(readingTtsOn('matching', { v: 1 })).toBe(false);
    expect(readingTtsOn('multiple_choice', { v: 1, tts: true })).toBe(true);
    expect(readingTtsOn('multiple_choice', { v: 1, tts: false })).toBe(false);
  });
});
