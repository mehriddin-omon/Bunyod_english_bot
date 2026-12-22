/**
 * PROFESSOR DINO — doimiy qiymatlar (2026-12-21).
 * Kayfiyatlar (preset) serverda turadi: ilova `GET /ai/moods` dan oladi, prompt matni ilovaga YUBORILMAYDI.
 */

export interface AiMood {
  id: string;
  nameUz: string;
  emoji: string;
  /** Ilovadagi qisqa tavsif */
  descUz: string;
  /** Claude'ga ketadigan uslub ko'rsatmasi (inglizcha) */
  prompt: string;
}

export const AI_MOODS: AiMood[] = [
  {
    id: 'dostona',
    nameUz: "Do'stona",
    emoji: '😊',
    descUz: 'Iliq, samimiy suhbatdosh',
    prompt:
      'Be warm, friendly and encouraging, like a kind older friend. Show genuine interest in what the student says and react to it before asking the next question.',
  },
  {
    id: 'qatiy',
    nameUz: "Qat'iy",
    emoji: '🧐',
    descUz: "Jiddiy o'qituvchi, aniq tuzatishlar",
    prompt:
      'Be a serious, focused teacher. Keep small talk to a minimum, point out mistakes clearly and ask precise questions. Stay polite.',
  },
  {
    id: 'hazilkash',
    nameUz: 'Hazilkash',
    emoji: '😄',
    descUz: 'Kulgili, hazil aralash suhbat',
    prompt:
      'Be playful and funny. Use light, clean jokes and dinosaur puns now and then, but keep the conversation moving and still help the student learn.',
  },
  {
    id: 'sabrli',
    nameUz: 'Sabrli',
    emoji: '🐢',
    descUz: "Sekin, oddiy so'zlar bilan",
    prompt:
      'Be extremely patient. Use very short, simple sentences and the most common words. Ask one easy question at a time. Praise every attempt.',
  },
  {
    id: 'imtihonchi',
    nameUz: 'Imtihonchi',
    emoji: '🎓',
    descUz: 'Multilevel / IELTS speaking imtihoni',
    prompt:
      'Act as a Multilevel / IELTS-style speaking examiner. No small talk and no jokes. Ask Part 1 questions (familiar topics) first, then a Part 2 style long-turn prompt, then Part 3 discussion questions. Do not correct inside your spoken reply; keep a neutral, professional tone.',
  },
  {
    id: 'rolli',
    nameUz: "Rolli o'yin",
    emoji: '🎭',
    descUz: "Do'kon, aeroport, mehmonxona…",
    prompt:
      'Play a role-play scenario (given in the session parameters). You play the staff member or the other person; the student plays the customer or traveller. Stay in character and make the situation realistic.',
  },
  {
    id: 'motivator',
    nameUz: 'Motivator',
    emoji: '🔥',
    descUz: "Ruhlantiruvchi, g'ayratli",
    prompt:
      'Be an energetic motivator. Celebrate progress, give short encouraging comments, and push the student to say a bit more each time.',
  },
  {
    id: 'talabchan',
    nameUz: 'Talabchan',
    emoji: '💪',
    descUz: "Hazilsiz, qisqa va talabchan",
    prompt:
      'Be demanding: no jokes, short direct corrections, and ask the student to try again or say it better. You are strict but NEVER rude, sarcastic or insulting.',
  },
];

export const AI_MOOD_IDS = AI_MOODS.map((m) => m.id);
export const moodById = (id: string): AiMood => AI_MOODS.find((m) => m.id === id) ?? AI_MOODS[0];

export const AI_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1'] as const;
export type AiLevel = (typeof AI_LEVELS)[number];

/** ESKIRGAN (2026-12-22): faqat eski ilova yuboradigan `minutes` ni validatsiya qilish uchun */
export const AI_MINUTES = [5, 10, 15] as const;
export const AI_SPEED_MIN = 0.7;
export const AI_SPEED_MAX = 1.2;

/** Rolli o'yin ssenariylari */
export const AI_SCENARIOS: { id: string; nameUz: string; emoji: string; en: string }[] = [
  { id: 'shop', nameUz: "Do'konda", emoji: '🛍️', en: 'a clothes shop (you are the shop assistant)' },
  { id: 'airport', nameUz: 'Aeroportda', emoji: '✈️', en: 'an airport check-in desk (you are the check-in agent)' },
  { id: 'hotel', nameUz: 'Mehmonxonada', emoji: '🏨', en: 'a hotel reception (you are the receptionist)' },
  { id: 'restaurant', nameUz: 'Restoranda', emoji: '🍽️', en: 'a restaurant (you are the waiter)' },
  { id: 'doctor', nameUz: 'Shifokorda', emoji: '🩺', en: "a doctor's office (you are the doctor)" },
];

// AI uchun coin YO'Q (2026-12-22, Mehriddin) — avvalgi AI_COIN_* qiymatlari olib tashlandi.

/** Rejalashtirilgan vaqtdan keyin qo'shimcha imkon (s) — oxirgi javob uzilib qolmasin */
export const AI_GRACE_SEC = 120;

/** Ovoz cheklovlari */
/**
 * Kunlik chegara o'chiq bo'lganda bitta suhbatning TEXNIK shifti (daqiqa, faol vaqt) — limit emas: unutilgan / tiqilib qolgan
 * suhbat cheksiz ochiq turmasin. O'quvchi keyin yangi suhbat boshlay oladi.
 */
export const AI_SESSION_CEILING_MIN = 180;

export const AI_MAX_AUDIO_BYTES = 5 * 1024 * 1024;
export const AI_MAX_AUDIO_SEC = 60;

/**
 * NARXLAR (taxminiy, USD) — faqat statistika uchun. Narx o'zgarsa shu yerda yangilanadi.
 * STT: ElevenLabs Scribe. TTS: flash/turbo modellari arzonroq, multilingual — qimmatroq. LLM: 1M token uchun.
 */
export const AI_PRICING = {
  sttPerHour: 0.2,
  ttsPer1kChars: { flash: 0.04, multilingual: 0.08 },
  llmPerMTok: {
    'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
    'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  } as Record<string, { input: number; output: number; cacheRead: number }>,
};

export function ttsPricePer1k(modelId: string): number {
  return /flash|turbo/i.test(modelId) ? AI_PRICING.ttsPer1kChars.flash : AI_PRICING.ttsPer1kChars.multilingual;
}

export function llmCost(model: string, u: { input: number; output: number; cacheRead: number }): number {
  const p = AI_PRICING.llmPerMTok[model] ?? AI_PRICING.llmPerMTok['claude-haiku-5-5'];
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead) / 1_000_000;
}

export function sttCost(seconds: number): number {
  return (seconds / 3600) * AI_PRICING.sttPerHour;
}

export function ttsCost(chars: number, modelId: string): number {
  return (chars / 1000) * ttsPricePer1k(modelId);
}

/** Xato kodlari (ilova shu `code` bo'yicha xabar ko'rsatadi) */
export const AI_ERR = {
  disabled: 'AI_DISABLED',
  notConfigured: 'AI_NOT_CONFIGURED',
  safetyCap: 'AI_DAILY_CAP',
  busy: 'AI_TURN_BUSY',
  notHeard: 'AI_NOT_HEARD',
  timeUp: 'AI_SESSION_TIME_UP',
  ended: 'AI_SESSION_ENDED',
  audio: 'AI_AUDIO_INVALID',
  upstream: 'AI_UPSTREAM',
} as const;
