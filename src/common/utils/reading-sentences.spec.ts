import { paragraphSentences, readingSentences, splitSentences } from './reading-sentences';

describe('reading-sentences', () => {
  it("gaplarga bo'ladi (tinish belgisi va qo'shtirnoq bilan)", () => {
    expect(splitSentences('Hi! My name is Tom. "Really?" Yes')).toEqual(['Hi!', 'My name is Tom.', '"Really?"', 'Yes']);
  });

  it("abzatslar yangi qator bo'yicha", () => {
    expect(paragraphSentences('One. Two.\n\nThree.')).toEqual([['One.', 'Two.'], ['Three.']]);
  });

  it("takrorsiz, bo'sh matnda bo'sh", () => {
    expect(readingSentences('A b. A b.')).toEqual(['A b.']);
    expect(readingSentences(null)).toEqual([]);
  });
});
