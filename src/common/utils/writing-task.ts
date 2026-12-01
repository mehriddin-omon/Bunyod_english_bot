import { BadRequestException } from '@nestjs/common';
import type {
  LessonWritingTask,
  WritingGenre,
  WritingTaskItem,
  WritingTaskKind,
} from 'src/common/core/entitys/lesson-writing-task.entity';

/**
 * WRITING topshirig'i — tekshirish, standart qiymatlar va API shakli (teacher va ilova uchun yagona).
 * Format: milliy sertifikat (Bilimni baholash agentligi, 2025): Part 1 — vaziyat + kelgan xat,
 * 1.1 do'stga norasmiy xat (~50 so'z), 1.2 muallifga rasmiy xat (120–150); Part 2 — onlayn matn (180–200).
 */

export const WRITING_GENRES: WritingGenre[] = ['blog', 'forum', 'article'];

/** Yangi blok qo'shilganda — bo'sh matnli, lekin to'g'ri so'z chegaralari bilan */
export function defaultItems(kind: WritingTaskKind): WritingTaskItem[] {
  if (kind === 'part2') {
    return [{ no: '2', title: 'Online post', prompt: '', minWords: 180, maxWords: 200, sample: null }];
  }
  return [
    { no: '1.1', title: 'Informal letter', prompt: '', minWords: 40, maxWords: 60, sample: null },
    { no: '1.2', title: 'Formal letter', prompt: '', minWords: 120, maxWords: 150, sample: null },
  ];
}

const clean = (v: unknown, max: number): string | null => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};

const clampInt = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Teacher yuborgan item'lar — `no` lar turga qarab qat'iy (1.1, 1.2 yoki 2), matnlar qisqartiriladi */
export function sanitizeItems(kind: WritingTaskKind, raw: unknown): WritingTaskItem[] {
  const defaults = defaultItems(kind);
  const list = Array.isArray(raw) ? raw : [];
  return defaults.map((d) => {
    const it = (list.find((x) => String((x as { no?: unknown })?.no) === d.no) ?? {}) as Record<string, unknown>;
    const minWords = clampInt(it.minWords, 10, 1000, d.minWords);
    const maxWords = Math.max(minWords, clampInt(it.maxWords, 10, 1000, d.maxWords));
    return {
      no: d.no,
      title: clean(it.title, 80) ?? d.title,
      prompt: clean(it.prompt, 2000) ?? '',
      minWords,
      maxWords,
      sample: clean(it.sample, 5000),
    };
  });
}

export function sanitizeGenre(v: unknown): WritingGenre | null {
  return WRITING_GENRES.includes(v as WritingGenre) ? (v as WritingGenre) : null;
}

export function sanitizeText(v: unknown, max: number): string | null {
  return clean(v, max);
}

/** O'quvchiga ko'rinadimi: kamida bitta item'ning topshiriq matni yozilgan */
export function isWritingReady(t: Pick<LessonWritingTask, 'items'>): boolean {
  return (t.items ?? []).some((i) => i.prompt.trim());
}

/** Teacher API shakli */
export function mapWritingTask(t: LessonWritingTask) {
  return {
    kind: t.kind,
    context: t.context,
    sourceText: t.sourceText,
    genre: t.genre,
    items: t.items ?? [],
    ready: isWritingReady(t),
  };
}

/** O'quvchi API shakli — namuna javob bu yerda YO'Q (baholangandan keyin ish bilan keladi) */
export function toAppWriting(t: LessonWritingTask) {
  return {
    id: t.id,
    kind: t.kind,
    context: t.context,
    sourceText: t.sourceText,
    genre: t.genre,
    order: t.orderIndex,
    items: (t.items ?? [])
      .filter((i) => i.prompt.trim())
      .map(({ no, title, prompt, minWords, maxWords }) => ({ no, title, prompt, minWords, maxWords })),
  };
}

/** So'z soni — ilova va veb bilan bir xil qoida: bo'shliqlar bo'yicha, harf/raqami bor bo'laklar */
export function countWords(text: string): number {
  return (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;
}

export function assertKind(v: unknown): WritingTaskKind {
  if (v === 'part1' || v === 'part2') return v;
  throw new BadRequestException("Writing turi noto'g'ri (part1 yoki part2)");
}
