import { TtsService, wordMarks } from './tts.service';

describe('TtsService.normalize', () => {
  it("bo'shliqlarni yig'adi", () => {
    expect(TtsService.normalize('  I   like\n tea. ')).toBe('I like tea.');
  });
});

describe('wordMarks', () => {
  const text = "I don't know.";
  const chars = text.split('');
  const alignment = {
    characters: chars,
    character_start_times_seconds: chars.map((_, i) => i * 0.1),
    character_end_times_seconds: chars.map((_, i) => i * 0.1 + 0.1),
  };

  it("so'zlar va vaqtlarini qaytaradi (tinish belgisisiz)", () => {
    expect(wordMarks(text, alignment)).toEqual([
      { i: 0, l: 1, s: 0, e: 100 },
      { i: 2, l: 5, s: 200, e: 700 },
      { i: 8, l: 4, s: 800, e: 1200 },
    ]);
  });

  it('matn mos kelmasa null', () => {
    expect(wordMarks('Other text', alignment)).toBeNull();
    expect(wordMarks(text, null)).toBeNull();
  });
});
