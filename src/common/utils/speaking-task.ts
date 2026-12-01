import { BadRequestException } from '@nestjs/common';
import type {
  LessonSpeakingTask,
  SpeakingExamPart,
  SpeakingPartType,
  SpeakingHintTone,
  SpeakingTaskHint,
  SpeakingTaskQuestion,
} from 'src/common/core/entitys/lesson-speaking-task.entity';

/** O'quvchi ishidagi savol raqami 1..30 (`speaking.service.ts` → parsePayload) */
export const SPEAKING_TASK_MAX_QUESTIONS = 30;
const TONES: SpeakingHintTone[] = ['affirm', 'negative', 'question'];

const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

/** O'quvchi ishidagi `taskKey`: ilova kontenti `lessonN:speaking`, teacher topshirig'i `task:<id>` */
export const speakingTaskKey = (taskId: string) => `task:${taskId}`;

/** Savollar: bo'shlari tashlanadi, raqamlar 1..n qayta beriladi */
export function sanitizeQuestions(raw: unknown): SpeakingTaskQuestion[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => ({
      q: text((x as { q?: unknown })?.q, 500),
      starters: (Array.isArray((x as { starters?: unknown })?.starters) ? ((x as { starters: unknown[] }).starters) : [])
        .map((s) => text(s, 120))
        .filter(Boolean)
        .slice(0, 4),
    }))
    .filter((x) => x.q)
    .slice(0, SPEAKING_TASK_MAX_QUESTIONS)
    .map((x, i) => ({ no: i + 1, q: x.q, ...(x.starters.length ? { starters: x.starters } : {}) }));
}

export function sanitizeHint(raw: unknown): SpeakingTaskHint | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { label?: unknown; chips?: unknown };
  const chips = (Array.isArray(r.chips) ? r.chips : [])
    .map((c) => ({
      tone: TONES.includes((c as { tone?: SpeakingHintTone })?.tone as SpeakingHintTone)
        ? ((c as { tone: SpeakingHintTone }).tone)
        : 'affirm',
      text: text((c as { text?: unknown })?.text, 80),
    }))
    .filter((c) => c.text)
    .slice(0, 6);
  const label = text(r.label, 60);
  return label || chips.length ? { label, chips } : null;
}

export function sanitizeSample(raw: unknown): { title: string; paragraphs: string[] } | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { title?: unknown; paragraphs?: unknown };
  const paragraphs = (Array.isArray(r.paragraphs) ? r.paragraphs : [])
    .map((p) => text(p, 2000))
    .filter(Boolean)
    .slice(0, 10);
  return paragraphs.length ? { title: text(r.title, 120), paragraphs } : null;
}

export function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

// ─── Imtihon formati: Part 1.1 / 1.2 / 2 / 3 (2026-11-28) ─────────────────────

/**
 * Mezon jadvali bo'yicha qoliplar. Vaqtlar standart — teacher o'zgartirishi mumkin (`prepSec`, `answerSec`).
 *  1.1 A1–A2 — shaxsiy savollar, ketma-ket, har biriga 30 s, tayyorgarliksiz;
 *  1.2 B1   — 2 rasm + savollar ketma-ket, har biriga 30 s, tayyorgarliksiz;
 *  2   B2   — 1 rasm + 3 savol BIRDANIGA, 1 daqiqa tayyorgarlik, 2 daqiqa javob (bitta yozuv);
 *  3   C1   — fikr + FOR / AGAINST jadvali, 1 daqiqa tayyorgarlik, 2 daqiqa javob (bitta yozuv).
 */
export const SPEAKING_PART_RULES: Record<
  SpeakingPartType,
  { label: string; level: string; prepSec: number; answerSec: number; maxQuestions: number; maxImages: number }
> = {
  p1_1: { label: 'Part 1.1', level: 'A1–A2', prepSec: 0, answerSec: 30, maxQuestions: 10, maxImages: 0 },
  p1_2: { label: 'Part 1.2', level: 'B1', prepSec: 0, answerSec: 30, maxQuestions: 10, maxImages: 2 },
  p2: { label: 'Part 2', level: 'B2', prepSec: 60, answerSec: 120, maxQuestions: 5, maxImages: 1 },
  p3: { label: 'Part 3', level: 'C1', prepSec: 60, answerSec: 120, maxQuestions: 0, maxImages: 0 },
};
export const SPEAKING_PART_ORDER: SpeakingPartType[] = ['p1_1', 'p1_2', 'p2', 'p3'];

const lines = (v: unknown, max: number, each: number) =>
  (Array.isArray(v) ? v : []).map((x) => text(x, each)).filter(Boolean).slice(0, max);

/** Faqat serverga yuklangan rasm (`POST /upload/image` → `/uploads/...`) */
const imageUrl = (v: unknown) => {
  const u = text(v, 300);
  return /^\/uploads\/[\w./-]+$/.test(u) && !u.includes('..') ? u : '';
};

/** Part'lar: noma'lum tur tashlanadi, har turdan bittasi, tartib 1.1 → 1.2 → 2 → 3 */
export function sanitizeParts(raw: unknown): SpeakingExamPart[] {
  if (!Array.isArray(raw)) return [];
  const byType = new Map<SpeakingPartType, SpeakingExamPart>();
  for (const x of raw) {
    const r = (x ?? {}) as Record<string, unknown>;
    const type = r.type as SpeakingPartType;
    const rule = SPEAKING_PART_RULES[type];
    if (!rule || byType.has(type)) continue;
    const part: SpeakingExamPart = {
      type,
      questions: lines(r.questions, rule.maxQuestions, 300),
      images: (Array.isArray(r.images) ? r.images : []).map(imageUrl).filter(Boolean).slice(0, rule.maxImages),
      prepSec: clampInt(r.prepSec, 0, 300, rule.prepSec),
      answerSec: clampInt(r.answerSec, 15, 300, rule.answerSec),
    };
    if (type === 'p3') {
      part.statement = text(r.statement, 300);
      part.forPoints = lines(r.forPoints, 6, 200);
      part.againstPoints = lines(r.againstPoints, 6, 200);
    }
    byType.set(type, part);
  }
  return SPEAKING_PART_ORDER.filter((t) => byType.has(t)).map((t) => byType.get(t)!);
}

/** Part to'liqmi: savoli (p3 da fikri) bor */
export const isPartReady = (p: SpeakingExamPart) => (p.type === 'p3' ? !!p.statement : p.questions.length > 0);

/**
 * O'quvchi ishidagi savollar (har biri — bitta ovoz yozuvi, teacher 1–5 baholaydi):
 * p1_1 / p1_2 — har savol alohida; p2 — savollar birga, bitta yozuv; p3 — fikrning o'zi, bitta yozuv.
 */
export function examQuestions(parts: SpeakingExamPart[]): SpeakingTaskQuestion[] {
  const out: { q: string; part: SpeakingPartType }[] = [];
  for (const p of parts.filter(isPartReady)) {
    if (p.type === 'p1_1' || p.type === 'p1_2') p.questions.forEach((q) => out.push({ q, part: p.type }));
    else if (p.type === 'p2') out.push({ q: p.questions.join('\n'), part: 'p2' });
    else out.push({ q: p.statement!, part: 'p3' });
  }
  return out.slice(0, SPEAKING_TASK_MAX_QUESTIONS).map((x, i) => ({ no: i + 1, ...x }));
}

/** Topshiriq ishlashga tayyormi (o'quvchiga ko'rsatiladimi) */
export function isTaskReady(t: Pick<LessonSpeakingTask, 'kind' | 'questions'> & { parts?: SpeakingExamPart[] | null }): boolean {
  if (t.kind === 'exam') return (t.parts ?? []).some(isPartReady) && (t.questions?.length ?? 0) > 0;
  return (t.questions?.length ?? 0) > 0 && (t.kind !== 'monologue' || t.questions.length === 1);
}

export function assertTaskValid(t: Pick<LessonSpeakingTask, 'kind' | 'questions'>) {
  if (t.kind === 'monologue' && t.questions.length > 1) {
    throw new BadRequestException('Monologda bitta mavzu bo\'ladi');
  }
}

/** Teacher panel uchun */
export function mapSpeakingTask(t: LessonSpeakingTask) {
  return {
    title: t.title,
    kind: t.kind,
    instructions: t.instructions,
    questions: t.questions ?? [],
    parts: t.kind === 'exam' ? t.parts ?? [] : null,
    writeFirst: t.kind === 'exam' ? !!t.writeFirst : false,
    hint: t.hint,
    sample: t.sample,
    maxSec: t.maxSec,
    minWords: t.minWords,
    ready: isTaskReady(t),
  };
}

/** Ilova uchun — `LocalSpeaking` (ilova `src/content/speaking/types.ts`) bilan bir xil shakl */
export function toAppSpeaking(t: LessonSpeakingTask) {
  return {
    id: t.id,
    key: speakingTaskKey(t.id),
    title: t.title || 'Speaking',
    kind: t.kind,
    instructions: t.instructions,
    questions: t.questions ?? [],
    // Imtihon formati — ilova Part ekranini ko'rsatadi; eski ilova `kind`ni tanimaydi va oddiy savollar
    // sifatida ochadi (minWords 0 — yozish shart emas, maxSec — eng uzun javob vaqti)
    ...(t.kind === 'exam' ? { parts: (t.parts ?? []).filter(isPartReady), writeFirst: !!t.writeFirst } : {}),
    ...(t.hint ? { hint: t.hint } : {}),
    ...(t.sample ? { sample: t.sample } : {}),
    maxSec: t.maxSec,
    minWords: t.minWords,
  };
}
