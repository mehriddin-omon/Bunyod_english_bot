/**
 * DARS METODIKA KARTASI (2026-12-22, Mehriddin: «AI o'qitish metodikasi teacher metodikasi bilan bir xil bo'lsin»).
 * Teacher dars muharririda Word (docx) yuklaydi → Claude kartani chiqaradi → teacher tahrirlaydi va tasdiqlaydi.
 * Dino FAQAT tasdiqlangan kartani ishlatadi: suhbatga ~400–600 token (butun fayl emas).
 *
 * Teacher metodikasi («Grammar (4th edition)»): qoida o'zbekcha tushuntiriladi → formula (S + V(-s) + SPS) →
 * raqamlangan qoidalar (EN misol + UZ tarjima) → doska: o'zbekcha gap SVOMPT bo'yicha inglizchaga yig'iladi.
 */

export interface CardFormula {
  /** Masalan «Darak gap», «So'roq gap» */
  label: string;
  formula: string;
  exampleEn: string;
  exampleUz: string;
}

export interface CardRule {
  /** Masalan «Takrorlanadigan ish-harakatlar» */
  titleUz: string;
  explainUz: string;
  exampleEn: string;
  exampleUz: string;
}

export interface CardBoardItem {
  uz: string;
  en: string;
}

export interface LessonAiCardContent {
  v: 1;
  topic: string;
  /** Mavzu 1–2 gapda, o'zbekcha */
  summaryUz: string;
  formulas: CardFormula[];
  rules: CardRule[];
  /** Doska: o'zbekcha gap → inglizcha (SVOMPT) */
  board: CardBoardItem[];
  /** Teacher izohi Dino uchun (ixtiyoriy): «Avval ot kesimni o'rgat», «Xatoda SVOMPT ni eslat» */
  notes: string;
}

export const CARD_LIMITS = { formulas: 6, rules: 8, board: 12, text: 400, short: 160, notes: 800 } as const;

const s = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Kiruvchi (teacher yoki Claude) kartani tozalash: uzunliklar va sonlar cheklanadi, bo'sh qatorlar tashlanadi */
export function normalizeCard(raw: unknown): LessonAiCardContent {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const arr = (v: unknown) => (Array.isArray(v) ? v : []) as Record<string, unknown>[];
  return {
    v: 1,
    topic: s(r.topic, CARD_LIMITS.short),
    summaryUz: s(r.summaryUz, CARD_LIMITS.text),
    formulas: arr(r.formulas)
      .map((f) => ({
        label: s(f?.label, CARD_LIMITS.short),
        formula: s(f?.formula, CARD_LIMITS.short),
        exampleEn: s(f?.exampleEn, CARD_LIMITS.short),
        exampleUz: s(f?.exampleUz, CARD_LIMITS.short),
      }))
      .filter((f) => f.formula)
      .slice(0, CARD_LIMITS.formulas),
    rules: arr(r.rules)
      .map((x) => ({
        titleUz: s(x?.titleUz, CARD_LIMITS.short),
        explainUz: s(x?.explainUz, CARD_LIMITS.text),
        exampleEn: s(x?.exampleEn, CARD_LIMITS.short),
        exampleUz: s(x?.exampleUz, CARD_LIMITS.short),
      }))
      .filter((x) => x.explainUz || x.exampleEn)
      .slice(0, CARD_LIMITS.rules),
    board: arr(r.board)
      .map((b) => ({ uz: s(b?.uz, CARD_LIMITS.short), en: s(b?.en, CARD_LIMITS.short) }))
      .filter((b) => b.uz && b.en)
      .slice(0, CARD_LIMITS.board),
    notes: s(r.notes, CARD_LIMITS.notes),
  };
}

export function isCardEmpty(c: LessonAiCardContent): boolean {
  return !c.topic && !c.formulas.length && !c.rules.length && !c.board.length;
}

// ─── Docx → karta (Claude) ──────────────────────────────────────────────────

const str = { type: 'string' } as const;

export const CARD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['topic', 'summaryUz', 'formulas', 'rules', 'board', 'notes'],
  properties: {
    topic: str,
    summaryUz: str,
    formulas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['label', 'formula', 'exampleEn', 'exampleUz'],
        properties: { label: str, formula: str, exampleEn: str, exampleUz: str },
      },
    },
    rules: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['titleUz', 'explainUz', 'exampleEn', 'exampleUz'],
        properties: { titleUz: str, explainUz: str, exampleEn: str, exampleUz: str },
      },
    },
    board: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['uz', 'en'],
        properties: { uz: str, en: str },
      },
    },
    notes: str,
  },
} as const;

export const CARD_EXTRACT_SYSTEM = `You prepare a short "methodology card" for an English grammar lesson, taken from a teacher's handout (Word file text below, mostly Uzbek explanations with English examples). An AI speaking tutor will teach the lesson exactly the way this teacher does, so keep the teacher's own wording, formulas and examples. Do not invent rules that are not in the text.

The teacher's method: explain the rule in Uzbek → give the structure formula (for example "S + V(-s) + SPS", "Do/Does + S + V + SPS ?") → numbered rules, each with an English example and its Uzbek translation → board work: an Uzbek sentence is built into English in SVOMPT order (Subject, Verb, Object, Manner, Place, Time).

Fill the card:
- topic: the grammar topic(s) in English as the handout names them; if the handout has several topics, join them with " / " (for example "Pronoun / SVOMPT / To be").
- summaryUz: 1–2 short sentences in Uzbek (Latin script): what the student learns.
- formulas: the structure formulas from the text (positive, question, negative…), up to 6. label in Uzbek (for example "Darak gap", "So'roq gap", "Inkor gap"), formula exactly as written, one English example and its Uzbek translation.
- rules: the main rules, up to 6, in the handout's order, covering every grammar topic of the handout (not only the first one). titleUz — a short Uzbek title, explainUz — the teacher's Uzbek explanation shortened to 1–2 sentences, one English example and its Uzbek translation (take them from the text).
- board: 6–8 practice pairs: a simple Uzbek sentence and its correct English translation in SVOMPT order, using only this lesson's grammar and easy words. Prefer sentences from the text (examples, "Board" sentences); if there are not enough, make similar simple ones. The Uzbek and English sentence of each pair must mean exactly the same thing — check every pair.
- notes: empty string.
Uzbek must be correct, natural Uzbek in Latin script (o', g', sh, ch); English must be correct. Before answering, re-read every example and translation pair and fix any mismatch or typo. Fix broken characters from the file. Skip alphabets, contacts, advertising, page numbers and exercise answer lines.
Reply only with the JSON object.`;

// ─── Karta → Dino ko'rsatmasi ───────────────────────────────────────────────

/** Dino uchun qisqa blok (suhbat parametrlari ichida) */
export function cardPromptBlock(c: LessonAiCardContent): string {
  const lines = [
    '# Teacher methodology card for this lesson (teach the grammar the way this teacher does)',
    `- Grammar topic: ${c.topic}${c.summaryUz ? ` — ${c.summaryUz}` : ''}`,
  ];
  if (c.formulas.length) {
    lines.push('- Formulas (say them exactly like this; the screen shows them):');
    for (const f of c.formulas) lines.push(`  • ${f.label ? `${f.label}: ` : ''}${f.formula}${f.exampleEn ? ` — e.g. "${f.exampleEn}"` : ''}`);
  }
  if (c.rules.length) {
    lines.push('- Rules (teacher\'s numbering; explain in Uzbek in "explainUz", keep "en" simple):');
    c.rules.forEach((r, i) => lines.push(`  RULE ${i + 1}: ${r.titleUz}. ${r.explainUz}${r.exampleEn ? ` Example: "${r.exampleEn}" (${r.exampleUz})` : ''}`));
  }
  lines.push(
    '- When the student makes a word-order mistake, name the SVOMPT part that is out of place (Subject, Verb, Object, Manner, Place, Time) in "explainUz".',
  );
  if (c.notes) lines.push(`- Teacher's notes: ${c.notes}`);
  return lines.join('\n');
}
