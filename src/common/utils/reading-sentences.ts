/**
 * READING OVOZI — matn gapma-gap ovozlashtiriladi (2026-12).
 * Ilova matnni AYNAN shu qoida bilan bo'lib, har gapni alohida `GET /tts?section=reading` bilan so'raydi —
 * server oldindan yaratgan fayllar keshga tushishi uchun bo'lish ikkala tomonda BIR XIL bo'lishi shart.
 * NUSXA: ilova `src/components/reading/useSentenceSpeech.ts` (`splitSentences`, `paragraphSentences`)
 * — `deploy/qa/check-copies.js` tekshiradi.
 */

/** Abzatsni gaplarga bo'lish: `. ! ?` (va ortidan qo'shtirnoq/qavs) bilan tugagan bo'lak — bitta gap */
export function splitSentences(paragraph: string): string[] {
  const out = paragraph.match(/[^.!?]+(?:[.!?]+["'»”)\]]*|$)/g) ?? [paragraph];
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Matn → abzatslar (yangi qator bo'yicha) → gaplar */
export function paragraphSentences(text: string): string[][] {
  return (text ?? '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(splitSentences);
}

/** Ovozlashtiriladigan gaplar (takrorsiz, tartib saqlanadi) */
export function readingSentences(text: string | null | undefined): string[] {
  return [...new Set(paragraphSentences(text ?? '').flat())];
}
