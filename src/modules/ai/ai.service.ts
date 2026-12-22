import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Repository } from 'typeorm';
import Anthropic from '@anthropic-ai/sdk';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import {
  AiCorrection,
  AiNewWord,
  AiSession,
  AiSessionSummary,
  AiTurn,
  AiUserSettings,
} from 'src/common/core/entitys/ai.entity';
import { LessonGatingService } from 'src/common/services/lesson-gating.service';
import { ElevenAlignment, ElevenLabsClient } from '../tts/elevenlabs.client';
import { TtsVoicesService } from '../tts/tts-voices.service';
import { AiCardsService } from './ai-cards.service';
import { ClaudeClient, ClaudeUsage } from './claude.client';
import { buildGreeting, lessonGreeting } from './ai-greetings';
import { checkFreeReply, FREE_INTENTS, FREE_SCHEMA, FREE_SYSTEM, freeParams, freeStudentBlock, freeUzbekMode, type FreeIntent, type FreeReply, type FreeStudentData } from './ai-free';
import { loadStudentSkills } from 'src/common/utils/student-skills';
import {
  LESSON_INTENTS,
  LESSON_SCHEMA,
  LESSON_SYSTEM,
  LessonItem,
  LessonState,
  MISTAKES_MAX,
  advanceLesson,
  checkLessonReply,
  currentWord,
  effectiveLevel,
  initLessonState,
  isLessonState,
  lessonInstruction,
  lessonParams,
  lastStudentText,
  retryTail,
  sizForm,
  stageView,
  stepCard,
  lessonTrace,
  masteryPct,
  uzbekWordCount,
  type LessonIntent,
  type LessonReply,
  type MistakeItem,
  type PrevLesson,
} from './ai-lesson';
import { AiLearnerProfile, type AiProfileLesson } from 'src/common/core/entitys/ai-learner-profile.entity';
import {
  AI_ERR,
  AI_GRACE_SEC,
  AI_SESSION_CEILING_MIN,
  AI_LEVELS,
  AI_MAX_AUDIO_BYTES,
  AI_MAX_AUDIO_SEC,
  AI_MOODS,
  AI_SCENARIOS,
  llmCost,
  moodById,
  sttCost,
  ttsCost,
} from './ai.constants';
import {
  DINO_SYSTEM,
  FALLBACK_REPLY,
  GRADE_SCHEMA,
  GRADE_SYSTEM,
  START_MESSAGE,
  TURN_SCHEMA,
  sessionParams,
} from './ai-prompt';
import { AiSettingsDto, StartAiSessionDto } from './dto/ai.dto';
import { LessonsService } from '../lessons/lessons.service';

type Requester = { sub: string; role: string };

export interface DinoItem {
  word: string;
  uz: string;
  exampleEn: string;
  exampleUz: string;
}

interface DinoReply {
  en: string;
  uz: string;
  corrections: AiCorrection[];
  newWords: AiNewWord[];
  end: boolean;
  explainUz: string;
  /** Ovoz bilan o'zbekcha tushuntirish — `en` dan OLDIN aytiladi (2026-12-22) */
  sayUz: string;
  item: DinoItem | null;
  advanced: boolean;
  askedHelp: boolean;
  /** Dars rejimi: o'quvchi so'ragan boshqa mavzu ('lesson' — darsga qaytish) */
  topic: string;
  wordPrefs: { word: string; pref: 'known' | 'uz' }[];
}

/** Daftardagi «o'zbekcha ko'proq» belgisi (so'z emas — `@` bilan boshlanadi, so'zlar ro'yxatiga chiqmaydi) */
const UZ_MORE_FLAG = '@uzbek';
/** Ko'nikma nomlari promptda inglizcha (inglizcha javobga o'zbekcha so'z aralashmasin) */
const SKILL_EN: Record<string, string> = { grammar: 'Grammar', reading: 'Reading', listening: 'Listening', speaking: 'Speaking', writing: 'Writing', vocabulary: 'Vocabulary' };
/** «O'zbekcha gapir» / «inglizcha gapir» — shu navbatdayoq til almashadi */
const ASK_UZ_RE = /o['ʻ’`]?zbek(cha| tilida)\s*(gapir|ayt|so['ʻ’`]?zla|tushuntir)/i;
const ASK_EN_RE = /(ingliz(cha| tilida)\s*(gapir|ayt|so['ʻ’`]?zla))|\bspeak english\b/i;

/** Tilni aralashtirish: daftardagi so'z belgilari soni chegarasi va promptga beriladigan biladigan so'zlar soni */
const OVERRIDES_MAX = 300;
const KNOWN_WORDS_IN_PROMPT = 80;

interface GradeReply {
  score: number;
  corrections: AiCorrection[];
  newWords: AiNewWord[];
  feedback: string;
  weak?: string[];
}

export interface AiAudio {
  base64: string;
  mime: 'audio/mpeg';
  alignment: ElevenAlignment | null;
}

/** Toshkent kuni boshlanishi (SQL ifodasi) */
/** Salom ovozlari keshi */
const GREET_DIR = path.join(process.cwd(), 'uploads', 'ai-greet');

const TASHKENT_DAY_START = `(date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent')`;

const countWords = (t: string) => t.split(/\s+/).filter((w) => /[A-Za-z]/.test(w)).length;

const clip = (s: unknown, max: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function cleanCorrections(list: unknown, max: number): AiCorrection[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((c: any) => ({ wrong: clip(c?.wrong, 200), right: clip(c?.right, 200), explainUz: clip(c?.explainUz, 300) }))
    .filter((c) => c.wrong && c.right && c.wrong.toLowerCase() !== c.right.toLowerCase())
    .slice(0, max);
}

function cleanItem(x: unknown): DinoItem | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const word = clip(o.word, 60);
  if (!word) return null;
  return { word, uz: clip(o.uz, 80), exampleEn: clip(o.exampleEn, 200), exampleUz: clip(o.exampleUz, 200) };
}

function cleanWords(list: unknown, max: number): AiNewWord[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((w: any) => ({ word: clip(w?.word, 60), uz: clip(w?.uz, 120) }))
    .filter((w) => w.word)
    .slice(0, max);
}

/**
 * PROFESSOR DINO — AI ovozli suhbat (2026-12-21).
 *
 * Bir navbat: ilova ovoz yozadi (m4a) → `POST /ai/chat/turn` → ElevenLabs Scribe (STT) → Claude (JSON javob)
 * → ElevenLabs TTS (with-timestamps, lab harakati uchun) → javob + bazaga MATN (ovoz saqlanmaydi).
 *
 * Cheklovlar: oddiy kunlik limit YO'Q (Mehriddin: 3–4 hafta statistika yig'iladi), faqat xavfsizlik chegarasi
 * `AI_DAILY_SAFETY_MINUTES` (standart 60) → 429; bir o'quvchida bir vaqtda bitta navbat (xotirada — backend BITTA
 * PM2 jarayonida). Hammasi `AI_ENABLED=true` bo'lgandagina ishlaydi.
 */
/** Avtomatik daraja: boshlang'ich, oyna (suhbatlar soni), ko'tarilish / tushish chegaralari (foiz) */
const AUTO_LEVEL_START = 'A1';
const AUTO_LEVEL_WINDOW = 3;
const AUTO_LEVEL_UP = 85;
const AUTO_LEVEL_DOWN = 50;

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  /** Hozir navbati ishlanayotgan o'quvchilar (bir vaqtda bitta navbat) */
  private readonly busy = new Set<string>();

  constructor(
    private readonly ds: DataSource,
    @InjectRepository(AiSession) private readonly sessions: Repository<AiSession>,
    @InjectRepository(AiTurn) private readonly turns: Repository<AiTurn>,
    @InjectRepository(AiUserSettings) private readonly settingsRepo: Repository<AiUserSettings>,
    private readonly claude: ClaudeClient,
    private readonly eleven: ElevenLabsClient,
    private readonly voices: TtsVoicesService,
    private readonly gating: LessonGatingService,
    private readonly cards: AiCardsService,
    @InjectRepository(AiLearnerProfile) private readonly profiles: Repository<AiLearnerProfile>,
    private readonly lessons: LessonsService,
  ) {}

  // ─── Holat ───────────────────────────────────────────────────────────────

  /** `AI_ENABLED=true` — funksiya yoqilgan (standart: o'chiq, «qorong'i» holda chiqariladi) */
  get enabled(): boolean {
    return process.env.AI_ENABLED === 'true';
  }

  private get configured(): boolean {
    return this.claude.configured && !!this.eleven.keyFor('student');
  }

  /**
   * Kunlik chegara (soniya). 2026-12-22 (Mehriddin): limit OLIB TASHLANDI — avval statistika yig'iladi (`/admin/ai/stats`:
   * o'quvchi × kun daqiqalari p50/p95/max), keyin aniq daqiqa belgilanadi. `AI_DAILY_SAFETY_MINUTES` faqat favqulodda yoqish uchun:
   * bo'sh yoki 0 — chegara YO'Q (null).
   */
  private get safetyCapSec(): number | null {
    const n = Number(process.env.AI_DAILY_SAFETY_MINUTES);
    return Number.isFinite(n) && n > 0 ? n * 60 : null;
  }

  private get maxHistory(): number {
    const n = Number(process.env.AI_MAX_TURN_HISTORY);
    return Number.isFinite(n) && n >= 2 ? Math.min(60, Math.floor(n)) : 20;
  }

  /** Ilova uchun: AI tabini ko'rsatish kerakmi */
  publicConfig() {
    return { enabled: this.enabled && this.configured };
  }

  private assertReady() {
    if (!this.enabled) {
      throw new ServiceUnavailableException({ code: AI_ERR.disabled, message: 'AI suhbat hozircha yoqilmagan' });
    }
    if (!this.configured) {
      throw new ServiceUnavailableException({ code: AI_ERR.notConfigured, message: 'AI sozlanmagan' });
    }
  }

  // ─── Sozlamalar, kayfiyatlar, mavzular ──────────────────────────────────

  private async loadSettings(userId: string): Promise<AiUserSettings> {
    const row = await this.settingsRepo.findOne({ where: { userId } });
    // Yangi o'quvchi — avtomatik daraja A1 dan (ustun standarti A2 o'zgartirilmadi)
    return row ?? this.settingsRepo.create({ userId, level: AUTO_LEVEL_START });
  }

  private settingsView(s: AiUserSettings) {
    return {
      mood: s.mood ?? 'dostona',
      voiceGender: (s.voiceGender === 'female' ? 'female' : 'male') as 'male' | 'female',
      speed: Number(s.speed ?? 1),
      translate: s.translate ?? true,
      correctNow: s.correctNow ?? true,
      level: s.level ?? AUTO_LEVEL_START,
      /** Daraja avtomatik (2026-12-22): o'quvchi tanlamaydi, suhbat natijalaridan `autoLevel` o'zgartiradi */
      levelAuto: true,
      consentGiven: !!s.consentAt,
    };
  }

  private applySettings(s: AiUserSettings, dto: AiSettingsDto) {
    if (dto.mood !== undefined) s.mood = moodById(dto.mood).id;
    if (dto.voiceGender !== undefined) s.voiceGender = dto.voiceGender === 'female' ? 'female' : 'male';
    if (dto.speed !== undefined) s.speed = String(Math.min(1.2, Math.max(0.7, Number(dto.speed) || 1)));
    if (dto.translate !== undefined) s.translate = !!dto.translate;
    if (dto.correctNow !== undefined) s.correctNow = !!dto.correctNow;
    // `dto.minutes` (eski ilova) — qabul qilinadi, lekin e'tiborsiz: «suhbat davomiyligi» sozlamasi olib tashlangan (2026-12-22)
    // `dto.level` (eski ilova) — e'tiborsiz: daraja AVTOMATIK (2026-12-22, Mehriddin), faqat `autoLevel` yozadi
    if (dto.consent === true && !s.consentAt) s.consentAt = new Date();
  }

  async getSettings(user: Requester) {
    return this.settingsView(await this.loadSettings(user.sub));
  }

  async updateSettings(user: Requester, dto: AiSettingsDto) {
    const s = await this.loadSettings(user.sub);
    this.applySettings(s, dto);
    return this.settingsView(await this.settingsRepo.save(s));
  }

  moods() {
    return {
      moods: AI_MOODS.map(({ id, nameUz, emoji, descUz }) => ({ id, nameUz, emoji, descUz })),
      scenarios: AI_SCENARIOS.map(({ id, nameUz, emoji }) => ({ id, nameUz, emoji })),
      levels: AI_LEVELS,
    };
  }

  /** GET /ai/topics — joriy dars, boshqa yetib kelgan darslar va erkin suhbat */
  async topics(user: Requester) {
    const [order, reached, completed, profile] = await Promise.all([
      this.gating.getPublishedLessonOrder(),
      this.gating.getReachedLessonIds(user.sub),
      this.gating.getCompletedLessonIds(user.sub),
      this.profiles.findOne({ where: { userId: user.sub } }),
    ]);
    // Har dars bo'yicha AI o'zlashtirish foizi (Dino daftaridan)
    const aiPct = new Map((profile?.lessons ?? []).map((x) => [x.lessonId, x.pct ?? null]));
    const units: { id: string; number: number }[] = await this.ds.query(`SELECT id, number FROM units`);
    const unitNo = new Map(units.map((u) => [u.id, Number(u.number)]));
    const posInUnit = new Map<string, number>();
    const counters = new Map<string, number>();
    for (const l of order) {
      const key = l.unitId ?? '-';
      const n = (counters.get(key) ?? 0) + 1;
      counters.set(key, n);
      posInUnit.set(l.id, n);
    }
    const visible = order.filter((l) => !reached || reached.has(l.id));
    const view = (l: (typeof order)[number]) => ({
      id: l.id,
      title: l.lessonName,
      code: l.unitId && unitNo.has(l.unitId) ? `${unitNo.get(l.unitId)}.${posInUnit.get(l.id)}` : null,
      completed: completed.has(l.id),
      aiPct: aiPct.get(l.id) ?? null,
    });
    // Joriy = birinchi tugatilmagan yetib kelgan dars, bo'lmasa oxirgisi
    const current = visible.find((l) => !completed.has(l.id)) ?? visible[visible.length - 1] ?? null;
    return {
      current: current ? view(current) : null,
      // Darslar tartibi: bo'lim raqami, keyin dars tartibi (1.1, 1.2, … 2.1) — getPublishedLessonOrder shunday qaytaradi
      lessons: visible.filter((l) => l.id !== current?.id).map(view),
      free: true,
    };
  }

  // ─── Suhbatni boshlash ──────────────────────────────────────────────────

  async start(user: Requester, dto: StartAiSessionDto) {
    this.assertReady();
    const s = await this.loadSettings(user.sub);
    this.applySettings(s, dto);
    if (!s.consentAt) {
      throw new ForbiddenException({
        code: 'AI_CONSENT_REQUIRED',
        message: "Avval rozilik bering: ovozingiz matnga aylantirish uchun AI xizmatiga yuboriladi",
      });
    }
    await this.settingsRepo.save(s);
    const settings = this.settingsView(s);

    await this.closeAbandoned(user.sub);
    await this.assertUnderCap(user.sub);

    // Mavzu
    let lessonId: string | null = null;
    let lessonTitle: string | null = null;
    let lessonWords: string[] = [];
    if (dto.topicType === 'lesson' && dto.lessonId) {
      const reached = await this.gating.getReachedLessonIds(user.sub);
      if (reached && !reached.has(dto.lessonId)) throw new ForbiddenException('Bu dars hali ochilmagan');
      const [l] = await this.ds.query(`SELECT id, lesson_name FROM lessons WHERE id = $1`, [dto.lessonId]);
      if (!l) throw new NotFoundException('Dars topilmadi');
      lessonId = l.id;
      lessonTitle = l.lesson_name;
      lessonWords = await this.lessonWords(user.sub, l.id);
    }
    // Bosqichli dars rejimi: maqsadli so'zlar dars lug'atidan (so'z — tarjima)
    // Metodika kartasi (teacher tasdiqlagan) bo'lsa — so'zlardan oldin «Qoida» va «Doska» bosqichlari
    const card = lessonId ? await this.cards.approvedCard(lessonId) : null;
    // Kartasiz dars (V2): darsdagi xato javoblar va reading matni ham kerak
    const lessonState = lessonId
      ? initLessonState({
          title: lessonTitle ?? '',
          card,
          vocab: await this.lessonVocab(user.sub, lessonId),
          prev: await this.prevLesson(user.sub, lessonId),
          mistakes: card ? [] : await this.lessonMistakes(user.sub, lessonId),
          text: card ? null : await this.lessonText(lessonId),
          uzMore: await this.wantsMoreUzbek(user.sub),
        })
      : null;

    const session = await this.sessions.save(
      this.sessions.create({
        studentId: user.sub,
        mood: settings.mood,
        topicType: lessonId ? 'lesson' : 'free',
        lessonId,
        scenario: settings.mood === 'rolli' ? (dto.scenario ?? AI_SCENARIOS[0].id) : null,
        level: settings.level,
        voiceGender: settings.voiceGender,
        speed: String(settings.speed),
        translate: settings.translate,
        correctNow: settings.correctNow,
        // Davomiylik sozlamasi yo'q (2026-12-22): suhbat «Yakunlash» yoki dars rejasi yakunigacha. Ustunda — suhbat
        // shifti = bugungi qolgan kunlik vaqt (`AI_DAILY_SAFETY_MINUTES`), shu bilan time_up = kunlik chegara.
        plannedMinutes:
          this.safetyCapSec == null
            ? AI_SESSION_CEILING_MIN
            : Math.max(1, Math.ceil((this.safetyCapSec - (await this.usedSecondsToday(user.sub))) / 60)),
        startedAt: new Date(),
        lastTurnAt: new Date(),
        lessonState: lessonState as unknown as Record<string, unknown> | null,
      }),
    );

    // Salom — tayyor qolipdan (Claude'ga so'rov YO'Q), ovozi keshdan: suhbat darhol boshlanadi
    const t0 = Date.now();
    const [u] = await this.ds.query(`SELECT first_name FROM users WHERE id = $1`, [user.sub]);
    // Dars suhbati: o'quvchi darsda nimani ishlagan va videoni ko'rganmi — salomda aytiladi/so'raladi
    const [sections, videos] = lessonId
      ? await Promise.all([
          this.lessons
            .getLesson(lessonId, user.sub)
            .then((l) =>
              ((l as { sections?: { type: string; completed: boolean; progressPercent?: number }[] }).sections ?? []).map((x) => ({
                type: x.type,
                completed: !!x.completed,
                pct: typeof x.progressPercent === 'number' ? x.progressPercent : null,
              })),
            )
            .catch((e) => {
              this.logger.warn(`Dars bo'limlari o'qilmadi: ${(e as Error).message}`);
              return [] as { type: string; completed: boolean; pct: number | null }[];
            }),
          this.lessonVideos(user.sub, lessonId),
        ])
      : [[], []];
    // Dars suhbati (V2): «Salom, Bobur! Bugun 1-dars: … Videoni ko'rding, mashqlar 70%. Boshlaymizmi?» — `lessonGreeting`
    let greet: { en: string; uz: string };
    let greetMixed: string | null = null;
    if (lessonId && lessonState) {
      const [{ n }] = await this.ds.query(`SELECT count(*)::int AS n FROM ai_sessions WHERE student_id = $1 AND id <> $2`, [user.sub, session.id]);
      const main = sections.filter((x) => ['grammar', 'reading', 'listening', 'quiz', 'vocabulary'].includes(x.type) && x.pct != null);
      const g = lessonGreeting({
        name: u?.first_name ?? null,
        lessonTitle: lessonTitle ?? '',
        topic: card?.topic ?? null,
        level: effectiveLevel(session.level, lessonState.uzMore),
        firstEver: Number(n) === 0,
        videos,
        exercisePct: main.length ? Math.round(main.reduce((a, x) => a + (x.pct ?? 0), 0) / main.length) : null,
      });
      greet = { en: g.en, uz: g.uz };
      if (g.mixed) greetMixed = g.uz;
    } else {
      const [{ n: prevN }] = await this.ds.query(`SELECT count(*)::int AS n FROM ai_sessions WHERE student_id = $1 AND id <> $2`, [user.sub, session.id]);
      const b = buildGreeting({
        firstEver: Number(prevN) === 0,
        moodId: session.mood,
        name: u?.first_name ?? null,
        lessonTitle,
        lessonWords,
        scenario: session.scenario,
      });
      greet = { en: b.en, uz: b.uz };
      // O'zbek rejimi (A1–A2 yoki o'quvchi o'zbekcha so'ragan) — salom ham o'zbekcha (erkin suhbat V2 bilan bir xil)
      if (session.mood !== 'rolli' && freeUzbekMode(session.level, await this.wantsMoreUzbek(user.sub))) greetMixed = b.uz;
    }
    const tts = await this.greetingAudio(greetMixed ?? greet.en, session, !!greetMixed);
    const totalMs = Date.now() - t0;

    const dino = await this.turns.save(
      this.turns.create({
        sessionId: session.id,
        idx: 0,
        role: 'dino',
        textEn: greet.en,
        textUz: greet.uz,
        // sayUz — ekrandagi aralash matn (o'zbekcha + inglizcha), ovoz ham shu
        meta: lessonState || greetMixed ? { ...(lessonState ? { stage: stageView(lessonState) } : {}), ...(greetMixed ? { mixed: greetMixed } : {}) } : null,
        corrections: null,
        newWords: null,
        llmMs: 0,
        ttsMs: tts.ms,
        totalMs,
        audioSec: tts.audioSec != null ? String(tts.audioSec) : null,
        ttsChars: tts.chars,
        inputTokens: 0,
        outputTokens: 0,
        refusal: false,
      }),
    );
    if (tts.chars) {
      await this.addTotals(session.id, { sttSec: 0, ttsChars: tts.chars, ttsModel: tts.modelId, usage: null, model: '' });
    }
    // Salom ham faol vaqt: kutish + Dino ovozi
    session.activeSec = Math.round(totalMs / 1000 + (tts.audioSec ?? 0));
    await this.sessions.update({ id: session.id }, { activeSec: session.activeSec });

    return {
      session: this.sessionView(session),
      dino: this.dinoView(dino, false),
      lesson: lessonState ? stageView(lessonState) : null,
      audio: tts.audio,
      timings: { sttMs: null, llmMs: 0, ttsMs: tts.ms, totalMs },
    };
  }

  /**
   * Bosqichli dars rejimining maqsadli so'zlari (2026-12-22, «birinchi 4 ta so'z» qoidasi o'rniga — vaqtinchalik tanlov,
   * o'quvchi profili/kesh qarori chiqquncha). Dars lug'atidan:
   * - CHIQARILADI: lug'atda mustahkam (`mastered`) yoki oson (≥ 2 urinish, xatosiz) so'zlar va oldingi AI suhbatlarida
   *   to'g'ri ishlatilgan so'zlar (`ai_sessions.lesson_state` → `learned`);
   * - TAKROR (`review`): lug'atda xato qilingan yoki AI suhbatida o'rganilmay qolgan so'zlar — qayta tushuntirilmaydi;
   * - YANGI: qolganlari. Tartib: yaqinda (3 kun ichida) ko'rilganlar → hali urinilmaganlar → dars tartibi.
   * Soni davomiylikka bog'liq emas: ≤ 4 yangi + ≤ 2 takror (`initLessonState`).
   */
  private async lessonVocab(userId: string, lessonId: string): Promise<LessonItem[]> {
    const q = (visible: boolean) =>
      this.ds.query(
        `SELECT v.word, MIN(t.word) AS uz,
                BOOL_OR(p.status = 'mastered' OR (COALESCE(p.attempts, 0) >= 2 AND COALESCE(p.wrong_attempts, 0) = 0)) AS known,
                BOOL_OR(COALESCE(p.wrong_attempts, 0) > 0) AS struggled,
                MAX(p.seen_at) AS seen_at,
                COALESCE(MAX(p.attempts), 0) AS attempts
           FROM vocabularys v
           JOIN vocabulary_relations r ON r.vocabulary_id = v.id
           JOIN vocabularys t ON t.id = r.translation_id
           LEFT JOIN user_vocabulary_progress p ON p.pair_id = r.id AND p.user_id = $2::uuid
          WHERE v.lesson_id = $1 AND v.lang = 'en' ${visible ? 'AND vocab_visible($2::uuid, v.lesson_id, v.set_no)' : ''}
          GROUP BY v.id, v.word, v.order_index
          ORDER BY (MAX(p.seen_at) > now() - interval '3 days') IS TRUE DESC,
                   (COALESCE(MAX(p.attempts), 0) = 0) DESC,
                   v.order_index ASC
          LIMIT 60`,
        [lessonId, userId],
      );
    let rows: { word: string; uz: string; known: boolean; struggled: boolean }[];
    try {
      rows = await q(true);
    } catch {
      rows = await q(false);
    }

    // Oldingi AI suhbatlari (shu dars): to'g'ri ishlatilgan so'zlar — o'tkazib yuboriladi, o'rganilmaganlar — takror
    const prev: { lesson_state: unknown }[] = await this.ds.query(
      `SELECT lesson_state FROM ai_sessions
        WHERE student_id = $1 AND lesson_id = $2 AND lesson_state IS NOT NULL
        ORDER BY started_at DESC LIMIT 20`,
      [userId, lessonId],
    );
    const aiLearned = new Set<string>();
    const aiMissed = new Set<string>();
    // «Buni bilaman» degan so'zlar — o'rgatilmaydi
    const ov = (await this.profiles.findOne({ where: { userId } }))?.overrides ?? {};
    for (const [w, pref] of Object.entries(ov)) if (pref === 'known') aiLearned.add(w);
    for (const { lesson_state: st } of prev) {
      if (!isLessonState(st)) continue;
      st.items.forEach((it, i) => {
        const k = it.word.trim().toLowerCase();
        if (st.learned.includes(i)) aiLearned.add(k);
        // shu so'zgacha yetib kelingan, lekin o'rganilmagan (so'zlar bosqichidan keyingi bosqichlar)
        else if (['teach', 'practice', 'free', 'wrap'].includes(st.stage) && (st.stage !== 'teach' || i < st.idx)) aiMissed.add(k);
      });
    }

    return rows
      .map((r) => {
        const word = clip(r.word, 40);
        const k = word.trim().toLowerCase();
        if (r.known || aiLearned.has(k)) return null;
        const review = !!r.struggled || aiMissed.has(k);
        return { word, uz: clip(r.uz, 60), ...(review ? { review: true } : {}) } as LessonItem;
      })
      .filter((r): r is LessonItem => !!r && !!r.word && !!r.uz);
  }

  /**
   * Tilni aralashtirish (2026-12-22, Mehriddin): o'quvchi biladigan so'zlar — lug'atda mustahkam (`mastered`) so'zlar (eng so'nggilari)
   * + daftardagi «buni bilaman»; o'zbekchasini so'ragan so'zlar — daftardagi «uz». Bitta GROUP BY so'rov + bitta qator.
   */
  private async wordKnowledge(userId: string): Promise<{ known: string[]; uz: string[] }> {
    const [rows, p] = await Promise.all([
      this.ds.query(
        `SELECT LOWER(v.word) AS word, MAX(COALESCE(p.last_attempt_at, p.last_reviewed_at, p.seen_at)) AS at
           FROM user_vocabulary_progress p
           JOIN vocabulary_relations r ON r.id = p.pair_id
           JOIN vocabularys v ON v.id = r.vocabulary_id AND v.lang = 'en'
          WHERE p.user_id = $1 AND p.status = 'mastered'
          GROUP BY LOWER(v.word) ORDER BY at DESC NULLS LAST LIMIT ${KNOWN_WORDS_IN_PROMPT}`,
        [userId],
      ) as Promise<{ word: string }[]>,
      this.profiles.findOne({ where: { userId } }),
    ]);
    const ov = Object.fromEntries(Object.entries(p?.overrides ?? {}).filter(([w]) => !w.startsWith('@')));
    const uz = Object.keys(ov).filter((w) => ov[w] === 'uz');
    const known = [...new Set([...Object.keys(ov).filter((w) => ov[w] === 'known'), ...rows.map((r) => clip(r.word, 40))])]
      .filter((w) => w && ov[w] !== 'uz')
      .slice(0, KNOWN_WORDS_IN_PROMPT);
    return { known, uz: uz.slice(0, 40) };
  }

  /** O'quvchi aytgan so'z belgilarini daftarga yozish (so'nggisi ustun, ≤ OVERRIDES_MAX) */
  private async saveWordPrefs(userId: string, prefs: { word: string; pref: 'known' | 'uz' }[]) {
    const p = (await this.profiles.findOne({ where: { userId } })) ?? this.profiles.create({ userId, lessons: [], overrides: {} });
    const ov: Record<string, 'known' | 'uz'> = { ...(p.overrides ?? {}) };
    for (const w of prefs) {
      delete ov[w.word];
      ov[w.word] = w.pref; // oxiriga — eng yangi
    }
    const keys = Object.keys(ov);
    p.overrides = Object.fromEntries(keys.slice(Math.max(0, keys.length - OVERRIDES_MAX)).map((k) => [k, ov[k]]));
    await this.profiles.save(p);
  }

  /** Dars lug'ati (inglizcha so'zlar) — Dino savollarida ishlatadi */
  private async lessonWords(userId: string, lessonId: string): Promise<string[]> {
    const q = (visible: boolean) =>
      this.ds.query(
        `SELECT v.word FROM vocabularys v
          WHERE v.lesson_id = $1 AND v.lang = 'en' ${visible ? 'AND vocab_visible($2::uuid, v.lesson_id, v.set_no)' : ''}
          ORDER BY v.order_index ASC LIMIT 40`,
        visible ? [lessonId, userId] : [lessonId],
      );
    let rows: { word: string }[];
    try {
      rows = await q(true);
    } catch {
      rows = await q(false); // vocab_visible funksiyasi yo'q bo'lsa (eski baza)
    }
    return [...new Set(rows.map((r) => clip(r.word, 40)).filter(Boolean))];
  }

  /** STT uchun kalit so'zlar: o'quvchi ismi + dars so'zlari (to'g'ri tanib olishga yordam) */
  private async sttTerms(session: AiSession): Promise<string[]> {
    const [u] = await this.ds.query(`SELECT first_name FROM users WHERE id = $1`, [session.studentId]);
    const words = session.lessonId ? await this.lessonWords(session.studentId, session.lessonId) : [];
    return [u?.first_name, 'Professor Dino', ...words].filter((x): x is string => !!x && typeof x === 'string');
  }

  /** Dars videolari: o'quvchi ko'rganmi (lesson_video_views, 85% — ko'rildi) */
  private lessonVideos(userId: string, lessonId: string): Promise<{ title: string; percent: number; watched: boolean }[]> {
    return this.ds.query(
      `SELECT v.title, COALESCE(w.percent, 0)::int AS percent, (w.completed_at IS NOT NULL) AS watched
         FROM lesson_videos v
         LEFT JOIN lesson_video_views w ON w.video_id = v.id AND w.user_id = $1
        WHERE v.lesson_id = $2 AND (v.video_url IS NOT NULL OR v.youtube_id IS NOT NULL)
        ORDER BY v.order_index ASC, v.created_at ASC LIMIT 8`,
      [userId, lessonId],
    );
  }

  private async sessionSystem(session: AiSession, lessonTitle?: string | null, lessonWords?: string[]) {
    if (session.lessonId && lessonTitle === undefined) {
      const [l] = await this.ds.query(`SELECT lesson_name FROM lessons WHERE id = $1`, [session.lessonId]);
      lessonTitle = l?.lesson_name ?? null;
      lessonWords = await this.lessonWords(session.studentId, session.lessonId);
    }
    const [[u], words, videos] = await Promise.all([
      this.ds.query(`SELECT first_name FROM users WHERE id = $1`, [session.studentId]) as Promise<{ first_name: string | null }[]>,
      this.wordKnowledge(session.studentId),
      session.lessonId ? this.lessonVideos(session.studentId, session.lessonId) : Promise.resolve([]),
    ]);
    return sessionParams({
      level: session.level,
      knownWords: words.known,
      uzWords: words.uz,
      lessonVideos: videos,
      moodId: session.mood,
      correctNow: session.correctNow,
      studentName: u?.first_name ?? null,
      lessonTitle: lessonTitle ?? null,
      lessonWords: lessonWords ?? [],
      scenario: session.scenario,
    });
  }

  // ─── Navbat ─────────────────────────────────────────────────────────────

  async turn(user: Requester, sessionId: string, file: Express.Multer.File | undefined) {
    this.assertReady();
    if (this.busy.has(user.sub)) {
      throw new HttpException(
        { code: AI_ERR.busy, message: 'Oldingi javob hali tayyorlanmoqda' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.busy.add(user.sub);
    try {
      return await this.runTurn(user, sessionId, file);
    } finally {
      this.busy.delete(user.sub);
    }
  }

  private async runTurn(user: Requester, sessionId: string, file: Express.Multer.File | undefined) {
    const t0 = Date.now();
    const session = await this.ownSession(user, sessionId);
    if (session.endedAt) throw new ConflictException({ code: AI_ERR.ended, message: 'Suhbat tugagan' });
    // Faol vaqt bo'yicha (jim turilgan vaqt sanalmaydi); boshlangan navbat oxirigacha ishlanadi
    if (session.activeSec >= session.plannedMinutes * 60) {
      throw new ConflictException({ code: AI_ERR.timeUp, message: 'Bugungi AI vaqti tugadi' });
    }
    await this.assertUnderCap(user.sub);

    if (!file?.buffer?.length) {
      throw new UnprocessableEntityException({ code: AI_ERR.audio, message: 'Ovoz yozilmadi' });
    }
    if (file.size > AI_MAX_AUDIO_BYTES) {
      throw new UnprocessableEntityException({ code: AI_ERR.audio, message: 'Ovoz juda uzun (ko\'pi bilan 60 soniya)' });
    }

    // 1) Nutq → matn
    const tStt = Date.now();
    let stt: { text: string; languageCode: string | null; audioSec: number | null };
    try {
      stt = await this.eleven.transcribe(file.buffer, file.originalname || 'audio.m4a', file.mimetype, await this.sttTerms(session));
    } catch (err) {
      this.logger.warn(`STT xato: ${(err as Error).message}`);
      throw new ServiceUnavailableException({ code: AI_ERR.upstream, message: "Ovozni matnga aylantirib bo'lmadi, qayta urinib ko'ring" });
    }
    const sttMs = Date.now() - tStt;
    const sttSec = stt.audioSec ?? 0;
    if (stt.audioSec != null && stt.audioSec > AI_MAX_AUDIO_SEC + 1) {
      await this.addTotals(session.id, { sttSec, ttsChars: 0, ttsModel: '', usage: null, model: '' });
      throw new UnprocessableEntityException({ code: AI_ERR.audio, message: "Ovoz juda uzun (ko'pi bilan 60 soniya)" });
    }
    const text = clip(stt.text, 1500);
    if (text.replace(/[^\p{L}\p{N}]/gu, '').length < 2) {
      await this.addTotals(session.id, { sttSec, ttsChars: 0, ttsModel: '', usage: null, model: '' });
      throw new UnprocessableEntityException({ code: AI_ERR.notHeard, message: 'Gapingiz eshitilmadi' });
    }

    // 2) Claude
    const history = await this.historyMessages(session.id);
    history.push({ role: 'user', content: text });
    const lesson = isLessonState(session.lessonState) ? session.lessonState : null;
    const remainingSec = session.plannedMinutes * 60 - session.activeSec;
    let llm: Awaited<ReturnType<AiService['askDino']>>;
    let nextLesson: LessonState | null = null;
    let spoken: string;
    /** Ekrandagi/ovozdagi matnda o'zbekcha bor (tarjima ko'rsatilmaydi, ovoz — eleven_v3) */
    let mixedText: string | null = null;
    let checks: { first: string[]; final: string[]; retried: boolean } | null = null;
    if (lesson) {
      // DARS (V2): bitta so'rov, server faqat tekshiradi va kerak bo'lsa 1 marta qayta yozdiradi
      const lr = await this.lessonTurn(session, lesson, history, remainingSec);
      llm = lr.llm;
      nextLesson = lr.next;
      checks = lr.checks;
      spoken = llm.reply.en;
      if (lr.mixed) mixedText = spoken;
    } else {
      // ERKIN SUHBAT (V2): bitta til, o'quvchi ma'lumoti bilan, server faqat tekshiradi
      const fr = await this.freeTurn(session, history);
      llm = fr.llm;
      checks = fr.checks;
      spoken = llm.reply.en;
      if (fr.mixed) mixedText = spoken;
    }
    const tts = await this.speak(spoken, session, !!mixedText);
    const totalMs = Date.now() - t0;

    // 4) Bazaga (faqat matn)
    const [{ next }] = await this.ds.query(
      `SELECT COALESCE(MAX(idx), -1) + 1 AS next FROM ai_turns WHERE session_id = $1`,
      [session.id],
    );
    const idx = Number(next);
    const corrections = llm.reply.corrections;
    await this.turns.save(
      this.turns.create({
        sessionId: session.id,
        idx,
        role: 'student',
        textEn: text,
        corrections: corrections.length ? corrections : null,
        sttMs,
        audioSec: stt.audioSec != null ? String(stt.audioSec) : null,
      }),
    );
    const dino = await this.turns.save(
      this.turns.create({
        sessionId: session.id,
        idx: idx + 1,
        role: 'dino',
        textEn: llm.reply.en,
        textUz: llm.reply.uz || null,
        newWords: llm.reply.newWords.length ? llm.reply.newWords : null,
        meta:
          llm.reply.explainUz || mixedText || llm.reply.item || nextLesson
            ? {
                explainUz: llm.reply.explainUz || null,
                sayUz: llm.reply.sayUz || null,
                mixed: mixedText,
                item: llm.reply.item,
                stage: nextLesson ? stageView(nextLesson) : null,
                ...(checks && (checks.first.length || checks.final.length) ? { checks } : {}),
              }
            : null,
        sttMs,
        llmMs: llm.ms,
        ttsMs: tts.ms,
        totalMs,
        audioSec: tts.audioSec != null ? String(tts.audioSec) : null,
        ttsChars: tts.chars,
        inputTokens: llm.usage.input,
        outputTokens: llm.usage.output,
        refusal: llm.refusal,
      }),
    );
    // Faol vaqt: o'quvchi gapi + javob tayyorlash + Dino ovozi
    const turnActive = Math.round((stt.audioSec ?? 0) + totalMs / 1000 + (tts.audioSec ?? 0));
    await this.ds.query(
      `UPDATE ai_sessions SET turns_count = turns_count + 1, student_words = student_words + $2, last_turn_at = now(),
              active_sec = active_sec + $3, lesson_state = COALESCE($4::jsonb, lesson_state)
        WHERE id = $1`,
      [session.id, countWords(text), turnActive, nextLesson ? JSON.stringify(nextLesson) : null],
    );
    await this.addTotals(session.id, { sttSec, ttsChars: tts.chars, ttsModel: tts.modelId, usage: llm.usage, model: llm.model });

    this.logger.log(
      `AI navbat ${session.id.slice(0, 8)}: stt ${sttMs} ms, llm ${llm.ms} ms, tts ${tts.ms} ms, jami ${totalMs} ms`,
    );
    const elapsedNow = session.activeSec + turnActive;
    return {
      student: { text, corrections, language: stt.languageCode },
      dino: this.dinoView(dino, llm.reply.end || (lesson?.stage === 'wrap')),
      lesson: nextLesson ? stageView(nextLesson) : null,
      audio: tts.audio,
      timings: { sttMs, llmMs: llm.ms, ttsMs: tts.ms, totalMs },
      session: {
        id: session.id,
        elapsedSec: elapsedNow,
        remainingSec: Math.max(0, session.plannedMinutes * 60 - elapsedNow),
        turnsCount: session.turnsCount + 1,
      },
    };
  }

  /** Oxirgi N navbat → Claude xabarlari (boshida sun'iy `user` xabari — ro'yxat `user` bilan boshlanishi shart) */
  private async historyMessages(sessionId: string): Promise<Anthropic.MessageParam[]> {
    const n = this.maxHistory;
    const rows = await this.turns.find({ where: { sessionId }, order: { idx: 'DESC' }, take: n });
    rows.reverse();
    const trimmed = rows.length && rows[0].idx > 0;
    const msgs: Anthropic.MessageParam[] = [
      { role: 'user', content: trimmed ? '[Earlier part of the conversation omitted.]' : START_MESSAGE },
    ];
    // Dino navbati: o'quvchi nimani ko'rgan/eshitgan bo'lsa (aralash matn) — shu
    for (const r of rows) msgs.push({ role: r.role === 'student' ? 'user' : 'assistant', content: (r.role === 'dino' && mixedOf(r)) || r.textEn });
    return msgs;
  }

  private async askDino(sessionSystem: string, messages: Anthropic.MessageParam[]) {
    try {
      const res = await this.claude.json<DinoReply>({
        stableSystem: DINO_SYSTEM,
        sessionSystem,
        messages,
        schema: TURN_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 600,
      });
      const d = res.data;
      const en = clip(d?.en, 600);
      if (!d || !en) {
        return {
          reply: { ...FALLBACK_REPLY, corrections: [], newWords: [], end: false, explainUz: '', sayUz: '', item: null, advanced: false, askedHelp: false, topic: '', wordPrefs: [] } as DinoReply,
          refusal: res.refusal,
          usage: res.usage,
          ms: res.ms,
          model: res.model,
        };
      }
      return {
        reply: {
          en,
          uz: clip(d.uz, 800),
          corrections: cleanCorrections(d.corrections, 2),
          newWords: cleanWords(d.newWords, 2),
          end: !!d.end,
          explainUz: clip(d.explainUz, 600),
          sayUz: clip(d.sayUz, 400),
          item: cleanItem(d.item),
          advanced: !!d.advanced,
          askedHelp: !!d.askedHelp,
          topic: clip(d.topic, 40),
          wordPrefs: (Array.isArray(d.wordPrefs) ? d.wordPrefs : [])
            .map((w) => ({ word: clip(w?.word, 40).toLowerCase(), pref: w?.pref === 'uz' ? 'uz' : 'known' }))
            .filter((w) => /[a-z]/.test(w.word))
            .slice(0, 5),
        } as DinoReply,
        refusal: false,
        usage: res.usage,
        ms: res.ms,
        model: res.model,
      };
    } catch (err) {
      this.logger.error(`Claude xato: ${(err as Error).message}`);
      if (err instanceof Anthropic.AuthenticationError) {
        throw new ServiceUnavailableException({ code: AI_ERR.notConfigured, message: 'AI sozlanmagan' });
      }
      if (err instanceof Anthropic.APIError) {
        throw new ServiceUnavailableException({ code: AI_ERR.upstream, message: "Professor Dino hozir javob bera olmayapti, birozdan so'ng urinib ko'ring" });
      }
      throw new ServiceUnavailableException({ code: AI_ERR.upstream, message: 'Professor Dino hozir javob bera olmayapti' });
    }
  }

  /**
   * DARS NAVBATI (V2, 2026-12-22). Claude (`AI_LESSON_MODEL`) `LESSON_SYSTEM` bilan BITTA javob yozadi; server uni o'zgartirmaydi,
   * faqat `checkLessonReply` bilan tekshiradi (> 3 gap, taqiqlangan ibora, ovozda formula, birinchi xatoda javob, til,
   * buzuq JSON). Muammo bo'lsa — muammolar ro'yxati bilan BIR MARTA qayta yozdiriladi; ikkinchisi ham buzuq bo'lsa
   * kamroq muammolisi olinadi. Ekran kartasi — server (`stepCard`, faqat yangi qoida).
   */
  private async lessonTurn(session: AiSession, lesson: LessonState, history: Anthropic.MessageParam[], remainingSec: number) {
    const [[l], [u], words] = await Promise.all([
      this.ds.query(`SELECT lesson_name FROM lessons WHERE id = $1`, [session.lessonId]) as Promise<{ lesson_name: string }[]>,
      this.ds.query(`SELECT first_name FROM users WHERE id = $1`, [session.studentId]) as Promise<{ first_name: string | null }[]>,
      this.wordKnowledge(session.studentId),
    ]);
    const card = lesson.rules?.length || lesson.board?.length ? await this.cards.approvedCard(session.lessonId!) : null;
    const sys =
      lessonParams({ moodPrompt: moodById(session.mood).prompt, name: u?.first_name ?? null, knownWords: words.known, uzWords: words.uz, card }) +
      '\n\n' +
      lessonInstruction(lesson, { title: l?.lesson_name ?? '', level: session.level }, remainingSec);

    const first = await this.askLesson(sys, history);
    let res = first;
    const firstChecks = checkLessonReply(first.data, lesson, session.level, lastStudentText(history), u?.first_name, history);
    let finalChecks = firstChecks;
    let usage = first.usage;
    let ms = first.ms;
    if (firstChecks.length) {
      const retry = await this.askLesson(sys, [...history, ...retryTail(first.data, firstChecks)]);
      usage = sumUsage(usage, retry.usage) ?? usage;
      ms += retry.ms;
      const c2 = checkLessonReply(retry.data, lesson, session.level, lastStudentText(history), u?.first_name, history);
      if (retry.data && (!first.data || c2.length <= firstChecks.length)) {
        res = retry;
        finalChecks = c2;
      }
      this.logger.warn(`Dino dars javobi qayta yozdirildi: ${firstChecks.join('; ')} → ${c2.length ? c2.join('; ') : 'OK'}`);
    }
    const d = res.data;
    const checks = { first: firstChecks, final: finalChecks, retried: firstChecks.length > 0 };
    if (!d || !d.say) {
      // Ikkala urinish ham ishlamadi — dars holati o'zgarmaydi, o'quvchidan qayta aytish so'raladi
      const uzTurn = ['A1', 'A2'].includes(effectiveLevel(session.level, lesson.uzMore));
      const say = uzTurn ? 'Uzr, yana bir bor ayta olasanmi?' : 'Sorry, could you say that again?';
      return {
        llm: { reply: this.lessonDino(say, uzTurn ? '' : 'Uzr, yana bir bor ayta olasanmi?', [], false, null), refusal: res.refusal, usage, ms, model: res.model },
        next: lesson,
        mixed: uzTurn,
        checks,
      };
    }
    const next = advanceLesson(lesson, { intent: d.intent, correct: d.correct, topic: d.topic }, remainingSec - 20);
    const item = stepCard(next);
    // Birinchi xato urinishda tuzatish ko'rsatilmaydi (javobni oldindan aytib qo'ymasin — faqat ishora)
    const hintTurn = d.intent === 'answer' && !d.correct && next.stage === lesson.stage && next.idx === lesson.idx && !lesson.detour;
    const corrections = hintTurn ? [] : d.corrections;
    await this.lessonPrefs(session.studentId, lesson, d).catch((e) => this.logger.warn(`So'z belgisi yozilmadi: ${(e as Error).message}`));
    const mixed = uzbekWordCount(d.say) >= 1;
    const tr = mixed ? null : await this.ensureUz(d.say, sizForm(d.uz) ? '' : d.uz);
    if (tr?.usage) usage = sumUsage(usage, tr.usage) ?? usage;
    return {
      llm: { reply: this.lessonDino(d.say, mixed ? '' : tr!.uz, corrections, d.end, item), refusal: res.refusal, usage, ms, model: res.model },
      next,
      mixed,
      checks,
    };
  }

  /**
   * ERKIN SUHBAT NAVBATI (V2, 2026-12-22). `FREE_SYSTEM` + o'quvchi ma'lumoti (mustahkam/qiynalgan so'zlar, ko'nikmalar, darslar).
   * Til — bitta xabarda bitta: A1–A2 yoki o'quvchi «o'zbekcha gapir» desa (daftarda `@uzbek`) — o'zbekcha, aks holda inglizcha.
   * `checkFreeReply` buzilish topsa — 1 marta qayta yozdiriladi.
   */
  private async freeTurn(session: AiSession, history: Anthropic.MessageParam[]) {
    const student = lastStudentText(history);
    const [[u], words, data, flag, lesson] = await Promise.all([
      this.ds.query(`SELECT first_name FROM users WHERE id = $1`, [session.studentId]) as Promise<{ first_name: string | null }[]>,
      this.wordKnowledge(session.studentId),
      this.freeData(session.studentId, session.id).catch((e) => {
        this.logger.warn(`O'quvchi ma'lumoti olinmadi: ${(e as Error).message}`);
        return null;
      }),
      this.wantsMoreUzbek(session.studentId),
      session.lessonId
        ? Promise.all([
            this.ds.query(`SELECT lesson_name FROM lessons WHERE id = $1`, [session.lessonId]) as Promise<{ lesson_name: string }[]>,
            this.lessonWords(session.studentId, session.lessonId),
          ])
        : Promise.resolve(null),
    ]);
    // So'rov shu navbatda darhol ishlaydi (model javobidan oldin): «o'zbekcha gapir» / «inglizcha gapir»
    let uzMore = flag;
    if (ASK_UZ_RE.test(student)) uzMore = true;
    if (ASK_EN_RE.test(student)) uzMore = false;
    let uzMode = freeUzbekMode(session.level, uzMore);
    const buildSys = () => freeParams({
      level: session.level,
      uzMode,
      moodId: session.mood,
      scenario: session.scenario,
      correctNow: session.correctNow,
      name: u?.first_name ?? null,
      lessonTitle: lesson?.[0]?.[0]?.lesson_name ?? null,
      lessonWords: lesson?.[1] ?? [],
      uzWords: words.uz,
    });
    // Ma'lumotnoma suhbat davomida o'zgarmaydi — keshlanadigan blok
    const block = freeStudentBlock(data, words.known);
    let sys = buildSys();
    let first = await this.askFree(block, sys, history);
    // Model til so'rovini tanidi, matn qoidasi tanimadi (STT: «English ça kapir») — shu navbatning o'zida tilni almashtirib qayta so'raladi
    const flip = first.data && ((first.data.intent === 'ask_english' && uzMode) || (first.data.intent === 'ask_uzbek' && !uzMode));
    if (flip) {
      uzMore = !uzMode;
      uzMode = uzMore;
      sys = buildSys();
      const again = await this.askFree(block, sys, history);
      again.usage = sumUsage(first.usage, again.usage) ?? again.usage;
      again.ms += first.ms;
      first = again;
    }
    let res = first;
    const firstChecks = checkFreeReply(first.data, uzMode, student, u?.first_name, history);
    let finalChecks = firstChecks;
    let usage = first.usage;
    let ms = first.ms;
    if (firstChecks.length) {
      const retry = await this.askFree(block, sys, [...history, ...retryTail(first.data, firstChecks)]);
      usage = sumUsage(usage, retry.usage) ?? usage;
      ms += retry.ms;
      const c2 = checkFreeReply(retry.data, uzMode, student, u?.first_name, history);
      if (retry.data && (!first.data || c2.length <= firstChecks.length)) {
        res = retry;
        finalChecks = c2;
      }
      this.logger.warn(`Dino erkin javobi qayta yozdirildi: ${firstChecks.join('; ')} → ${c2.length ? c2.join('; ') : 'OK'}`);
    }
    const checks = { first: firstChecks, final: finalChecks, retried: firstChecks.length > 0 };
    const d = res.data;
    if (!d || !d.say) {
      const say = uzMode ? 'Uzr, yana bir bor ayta olasanmi?' : 'Sorry, could you say that again?';
      return { llm: { reply: this.lessonDino(say, uzMode ? '' : 'Uzr, yana bir bor ayta olasanmi?', [], false, null), refusal: res.refusal, usage, ms, model: res.model }, mixed: uzMode, checks };
    }
    // Daftar: so'z belgilari + til tanlovi (xato suhbatni to'xtatmaydi)
    const prefs = [...d.wordPrefs];
    if (d.intent === 'ask_uzbek' || (uzMore && !flag)) prefs.push({ word: UZ_MORE_FLAG, pref: 'uz' });
    await (prefs.length ? this.saveWordPrefs(session.studentId, prefs) : Promise.resolve())
      .then(() => ((d.intent === 'ask_english' || (!uzMore && flag)) ? this.clearUzbekFlag(session.studentId) : undefined))
      .catch((e) => this.logger.warn(`So'z belgisi yozilmadi: ${(e as Error).message}`));
    const mixed = uzbekWordCount(d.say) >= 1;
    const tr = mixed ? null : await this.ensureUz(d.say, sizForm(d.uz) ? '' : d.uz);
    if (tr?.usage) usage = sumUsage(usage, tr.usage) ?? usage;
    const reply = this.lessonDino(d.say, mixed ? '' : tr!.uz, d.corrections, d.end, null);
    reply.newWords = d.newWords;
    return { llm: { reply, refusal: res.refusal, usage, ms, model: res.model }, mixed, checks };
  }

  /**
   * O'quvchi ma'lumotnomasi — suhbat BOSHIDA bir marta olinadi va shu suhbat davomida o'zgarmaydi (system bloki keshlanadi).
   * Kalit — suhbat id; server qayta ishga tushsa qayta olinadi. 3 soatdan eskilari tozalanadi.
   */
  private freeDataCache = new Map<string, { at: number; data: FreeStudentData }>();
  private async freeData(userId: string, sessionId: string): Promise<FreeStudentData> {
    const c = this.freeDataCache.get(sessionId);
    if (c) return c.data;
    for (const [k, v] of this.freeDataCache) if (Date.now() - v.at > 3 * 3600_000) this.freeDataCache.delete(k);
    const [strong, hard, [cnt], last, sk] = await Promise.all([
      // Yodlangan so'zlar — FSRS barqarorligi eng yuqori 40 ta (mustahkam yoki 2+ takror pog'onasi)
      this.ds.query(
        `SELECT LOWER(v.word) AS word, MAX(COALESCE(p.fsrs_stability, 0)) AS st
           FROM user_vocabulary_progress p
           JOIN vocabulary_relations r ON r.id = p.pair_id
           JOIN vocabularys v ON v.id = r.vocabulary_id AND v.lang = 'en'
          WHERE p.user_id = $1 AND (p.status = 'mastered' OR p.srs_step >= 2 OR p.fsrs_stability >= 7)
          GROUP BY LOWER(v.word) ORDER BY st DESC, LOWER(v.word) LIMIT 40`,
        [userId],
      ) as Promise<{ word: string }[]>,
      this.ds.query(
        `SELECT LOWER(v.word) AS word, MAX(p.wrong_attempts) AS w
           FROM user_vocabulary_progress p
           JOIN vocabulary_relations r ON r.id = p.pair_id
           JOIN vocabularys v ON v.id = r.vocabulary_id AND v.lang = 'en'
          WHERE p.user_id = $1 AND p.wrong_attempts >= 2 AND p.status <> 'mastered' AND p.growth_cleared = false
          GROUP BY LOWER(v.word) ORDER BY w DESC LIMIT 15`,
        [userId],
      ) as Promise<{ word: string }[]>,
      this.ds.query(
        `SELECT count(*) FILTER (WHERE status = 'completed')::int AS done, count(*) FILTER (WHERE status = 'in_progress')::int AS started
           FROM lesson_progress WHERE user_id = $1`,
        [userId],
      ) as Promise<{ done: number; started: number }[]>,
      this.ds.query(
        `SELECT l.lesson_name AS name, lp.score, (lp.status = 'completed') AS done
           FROM lesson_progress lp JOIN lessons l ON l.id = lp.lesson_id
          WHERE lp.user_id = $1 AND lp.status <> 'not_started'
          ORDER BY lp.updated_at DESC LIMIT 3`,
        [userId],
      ) as Promise<{ name: string; score: number | null; done: boolean }[]>,
      loadStudentSkills(this.ds, userId),
    ]);
    const data: FreeStudentData = {
      mastered: strong.map((w) => clip(w.word, 40)),
      hard: hard.map((h) => clip(h.word, 40)),
      skills: sk.skills.map((x) => ({ label: SKILL_EN[x.key] ?? x.label, pct: x.pct == null ? null : Math.round(x.pct) })),
      lessonsDone: cnt?.done ?? 0,
      lessonsStarted: cnt?.started ?? 0,
      lastLessons: last.map((x) => ({ name: clip(x.name, 60), score: x.score, done: !!x.done })),
    };
    this.freeDataCache.set(sessionId, { at: Date.now(), data });
    return data;
  }

  private async clearUzbekFlag(userId: string) {
    const p = await this.profiles.findOne({ where: { userId } });
    if (!p?.overrides?.[UZ_MORE_FLAG]) return;
    const ov = { ...p.overrides };
    delete ov[UZ_MORE_FLAG];
    p.overrides = ov;
    await this.profiles.save(p);
  }

  /**
   * «Tarjima» matni: model `uz` ni tashlab ketsa (Haiku ba'zan qayta yozishda), faqat tarjima so'raladi —
   * Dino gapi (`say`) o'zgarmaydi. Xato bo'lsa tarjimasiz (ilovada «Tarjima» tugmasi chiqmaydi).
   */
  private async ensureUz(say: string, uz: string): Promise<{ uz: string; usage: ClaudeUsage | null }> {
    if (uz.trim()) return { uz, usage: null };
    try {
      const res = await this.claude.json<{ uz: string }>({
        stableSystem:
          'Translate the English text into natural Uzbek (Latin script). Always informal "sen" (never "siz"). Keep English words that are being taught in quotes as they are. Reply only with the JSON.',
        messages: [{ role: 'user', content: say }],
        schema: { type: 'object', properties: { uz: { type: 'string' } }, required: ['uz'], additionalProperties: false },
        maxTokens: 300,
        model: this.claude.lessonModel,
      });
      return { uz: clip(res.data?.uz, 800), usage: res.usage };
    } catch (e) {
      this.logger.warn(`Tarjima olinmadi: ${(e as Error).message}`);
      return { uz: '', usage: null };
    }
  }

  private async askFree(cachedSystem: string, sessionSystem: string, messages: Anthropic.MessageParam[]) {
    try {
      const res = await this.claude.json<FreeReply>({
        stableSystem: FREE_SYSTEM,
        cachedSystem,
        sessionSystem,
        messages,
        schema: FREE_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 500,
        model: this.claude.lessonModel,
      });
      const d = res.data;
      const data: FreeReply | null = d
        ? {
            intent: ((FREE_INTENTS as readonly string[]).includes(d.intent) ? d.intent : 'answer') as FreeIntent,
            say: clip(d.say, 600),
            uz: clip(d.uz, 800),
            corrections: cleanCorrections(d.corrections, 2),
            newWords: cleanWords(d.newWords, 2),
            wordPrefs: (Array.isArray(d.wordPrefs) ? d.wordPrefs : [])
              .map((w) => ({ word: clip(w?.word, 40).toLowerCase(), pref: (w?.pref === 'uz' ? 'uz' : 'known') as 'uz' | 'known' }))
              .filter((w) => /[a-z]/.test(w.word) && !w.word.startsWith('@'))
              .slice(0, 5),
            end: !!d.end,
          }
        : null;
      return { data, refusal: res.refusal, usage: res.usage, ms: res.ms, model: res.model };
    } catch (err) {
      this.logger.error(`Claude xato: ${(err as Error).message}`);
      if (err instanceof Anthropic.AuthenticationError) {
        throw new ServiceUnavailableException({ code: AI_ERR.notConfigured, message: 'AI sozlanmagan' });
      }
      throw new ServiceUnavailableException({ code: AI_ERR.upstream, message: "Professor Dino hozir javob bera olmayapti, birozdan so'ng urinib ko'ring" });
    }
  }

  private lessonDino(say: string, uz: string, corrections: AiCorrection[], end: boolean, item: DinoItem | null): DinoReply {
    return { en: say, uz, corrections, newWords: [], end, explainUz: '', sayUz: '', item, advanced: false, askedHelp: false, topic: '', wordPrefs: [] };
  }

  /** «Bilaman» (tekshiruvdan o'tsa) → known; «o'zbekcha» → uz + daftarda «o'zbekcha ko'proq» belgisi */
  private async lessonPrefs(userId: string, s: LessonState, d: LessonReply) {
    const word = (currentWord(s) ?? d.word).trim().toLowerCase().slice(0, 40);
    const prefs: { word: string; pref: 'known' | 'uz' }[] = [];
    if (s.check && d.intent === 'answer' && d.correct && /[a-z]/.test(word)) prefs.push({ word, pref: 'known' });
    if (d.intent === 'ask_uzbek') {
      if (/[a-z]/.test(word)) prefs.push({ word, pref: 'uz' });
      prefs.push({ word: UZ_MORE_FLAG, pref: 'uz' });
    }
    if (prefs.length) await this.saveWordPrefs(userId, prefs);
  }

  private async askLesson(sessionSystem: string, messages: Anthropic.MessageParam[]) {
    try {
      const res = await this.claude.json<LessonReply>({
        stableSystem: LESSON_SYSTEM,
        sessionSystem,
        messages,
        schema: LESSON_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 500,
        model: this.claude.lessonModel,
      });
      const d = res.data;
      const data: LessonReply | null = d
        ? {
            intent: ((LESSON_INTENTS as readonly string[]).includes(d.intent) ? d.intent : 'answer') as LessonIntent,
            correct: !!d.correct,
            say: clip(d.say, 600),
            uz: clip(d.uz, 700),
            topic: clip(d.topic, 40),
            word: clip(d.word, 40),
            corrections: cleanCorrections(d.corrections, 2),
            end: !!d.end,
          }
        : null;
      return { data, refusal: res.refusal, usage: res.usage, ms: res.ms, model: res.model };
    } catch (err) {
      this.logger.error(`Claude xato (dars): ${(err as Error).message}`);
      if (err instanceof Anthropic.AuthenticationError) {
        throw new ServiceUnavailableException({ code: AI_ERR.notConfigured, message: 'AI sozlanmagan' });
      }
      throw new ServiceUnavailableException({ code: AI_ERR.upstream, message: "Professor Dino hozir javob bera olmayapti, birozdan so'ng urinib ko'ring" });
    }
  }

  /** Kartasiz dars: o'quvchi shu dars mashqlarida xato qilgan savollar (qolip mashqlari + ilova ichidagi mashqlar) */
  private async lessonMistakes(userId: string, lessonId: string): Promise<MistakeItem[]> {
    const [tpl, app] = await Promise.all([
      this.ds.query(
        `SELECT ei.item_text AS q, sa.given_answer AS given, ei.correct_answer AS expected
           FROM student_answers sa JOIN exercise_items ei ON ei.id = sa.question_id
          WHERE sa.user_id = $1 AND sa.lesson_id = $2 AND sa.is_correct = false
          ORDER BY sa.answered_at DESC LIMIT 12`,
        [userId, lessonId],
      ) as Promise<MistakeItem[]>,
      this.ds.query(
        `SELECT it->>'q' AS q, it->>'given' AS given, it->>'expected' AS expected
           FROM exercise_results r, jsonb_array_elements(CASE WHEN jsonb_typeof(r.items) = 'array' THEN r.items ELSE '[]'::jsonb END) it
          WHERE r.user_id = $1 AND r.lesson_id = $2 AND it->>'ok' = 'false'
          ORDER BY r.answered_at DESC LIMIT 12`,
        [userId, lessonId],
      ) as Promise<MistakeItem[]>,
    ]).catch((e) => {
      this.logger.warn(`Dars xatolari o'qilmadi: ${(e as Error).message}`);
      return [[], []] as MistakeItem[][];
    });
    const seen = new Set<string>();
    const out: MistakeItem[] = [];
    for (const m of [...tpl, ...app]) {
      const q = clip(m.q, 200);
      const expected = clip(m.expected, 120);
      if (!q || !expected || q.length < 4 || seen.has(q.toLowerCase())) continue;
      seen.add(q.toLowerCase());
      out.push({ q, given: clip(m.given, 120), expected });
      if (out.length >= MISTAKES_MAX) break;
    }
    return out;
  }

  /** Kartasiz dars: reading matni (bo'lmasa — qolip matni) */
  private async lessonText(lessonId: string): Promise<string | null> {
    const [r] = await this.ds.query(
      `SELECT text_content AS t FROM reading_contents WHERE lesson_id = $1 AND length(coalesce(text_content, '')) > 40 ORDER BY order_index ASC LIMIT 1`,
      [lessonId],
    );
    if (r?.t) return String(r.t);
    const [e] = await this.ds.query(
      `SELECT settings->>'passage' AS t FROM exercises WHERE lesson_id = $1 AND length(coalesce(settings->>'passage', '')) > 40 ORDER BY order_index ASC LIMIT 1`,
      [lessonId],
    );
    return e?.t ? String(e.t) : null;
  }

  /** O'quvchi avval «o'zbekcha ayting» degan (daftar) — o'zbekcha ulush bir pog'ona ko'proq */
  private async wantsMoreUzbek(userId: string): Promise<boolean> {
    const p = await this.profiles.findOne({ where: { userId } });
    return p?.overrides?.[UZ_MORE_FLAG] === 'uz';
  }

  /** Dino ovozi (ElevenLabs, with-timestamps). Xato bo'lsa — ovozsiz (matn baribir chiqadi). */
  private async speak(text: string, session: AiSession, mixedUz = false) {
    const gender = session.voiceGender === 'female' ? 'female' : 'male';
    const voiceId = (await this.voices.voiceIdForDino(gender)) || this.eleven.voiceId;
    const t = Date.now();
    if (!voiceId) {
      return { audio: null as AiAudio | null, ms: 0, chars: 0, audioSec: null as number | null, modelId: '' };
    }
    try {
      // O'zbekcha aralash — faqat eleven_v3 o'qiy oladi (boshqa modellar o'zbekchani qo'llamaydi)
      const sp = await this.eleven.speakChat(text, voiceId, {
        speed: Number(session.speed) || 1,
        ...(mixedUz ? { mixedUz: true, modelId: process.env.AI_TTS_UZ_MODEL_ID?.trim() || 'eleven_v3' } : {}),
      });
      const ends = sp.alignment?.character_end_times_seconds ?? [];
      return {
        audio: { base64: sp.audio.toString('base64'), mime: 'audio/mpeg', alignment: sp.alignment } as AiAudio,
        ms: Date.now() - t,
        chars: text.length,
        audioSec: ends.length ? Math.round(ends[ends.length - 1] * 100) / 100 : null,
        modelId: sp.modelId,
      };
    } catch (err) {
      this.logger.warn(`Dino TTS xato: ${(err as Error).message}`);
      return { audio: null as AiAudio | null, ms: Date.now() - t, chars: 0, audioSec: null as number | null, modelId: '' };
    }
  }

  /**
   * Salom ovozi — kesh (`uploads/ai-greet/<sha256>.json`, kalit: ovoz | model | tezlik | matn). Bir xil salom bir marta
   * yaratiladi; keshdan berilganda `chars = 0` (kredit sarflanmadi). Xato bo'lsa — oddiy `speak`.
   */
  private async greetingAudio(text: string, session: AiSession, mixedUz = false) {
    const gender = session.voiceGender === 'female' ? 'female' : 'male';
    const voiceId = (await this.voices.voiceIdForDino(gender)) || this.eleven.voiceId;
    if (!voiceId) return this.speak(text, session, mixedUz);
    const model = mixedUz
      ? process.env.AI_TTS_UZ_MODEL_ID?.trim() || 'eleven_v3'
      : process.env.AI_TTS_MODEL_ID?.trim() || this.eleven.modelId;
    const key = createHash('sha256').update(`${voiceId}|${model}|${Number(session.speed) || 1}|${text}`).digest('hex');
    const file = path.join(GREET_DIR, `${key}.json`);
    const t = Date.now();
    try {
      const c = JSON.parse(await fs.readFile(file, 'utf8')) as { audio: AiAudio; audioSec: number | null; modelId: string };
      return { audio: c.audio, ms: Date.now() - t, chars: 0, audioSec: c.audioSec, modelId: c.modelId };
    } catch {
      /* keshda yo'q */
    }
    const r = await this.speak(text, session, mixedUz);
    if (r.audio) {
      await fs
        .mkdir(GREET_DIR, { recursive: true })
        .then(() => fs.writeFile(file, JSON.stringify({ audio: r.audio, audioSec: r.audioSec, modelId: r.modelId })))
        .catch((e: Error) => this.logger.warn(`Salom keshi yozilmadi: ${e.message}`));
    }
    return r;
  }

  /** Suhbat jami statistikasi va taxminiy narx (atomik qo'shish) */
  private async addTotals(
    sessionId: string,
    x: { sttSec: number; ttsChars: number; ttsModel: string; usage: ClaudeUsage | null; model: string },
  ) {
    const u = x.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    // cache_creation tokenlari oddiy kirish narxidan ~1.25x — taxminiy hisobda input'ga qo'shiladi
    const cost =
      sttCost(x.sttSec) +
      (x.ttsChars ? ttsCost(x.ttsChars, x.ttsModel) : 0) +
      (x.usage ? llmCost(x.model, { input: u.input + u.cacheWrite * 1.25, output: u.output, cacheRead: u.cacheRead }) : 0);
    await this.ds.query(
      `UPDATE ai_sessions SET
          stt_seconds = stt_seconds + $2, tts_chars = tts_chars + $3,
          input_tokens = input_tokens + $4, output_tokens = output_tokens + $5, cache_read_tokens = cache_read_tokens + $6,
          est_cost_usd = est_cost_usd + $7
        WHERE id = $1`,
      [sessionId, x.sttSec, x.ttsChars, u.input + u.cacheWrite, u.output, u.cacheRead, cost],
    );
  }

  // ─── Yakunlash ──────────────────────────────────────────────────────────

  async end(user: Requester, id: string, reason: 'student' | 'time_up' = 'student') {
    const session = await this.ownSession(user, id);
    if (session.endedAt) return this.result(session);

    const now = Date.now();
    const durationSec = Math.round(Math.min(session.activeSec, session.plannedMinutes * 60 + AI_GRACE_SEC));
    const studentTurns = await this.turns.find({ where: { sessionId: id }, order: { idx: 'ASC' } });

    // Baho — kamida 2 ta o'quvchi gapi bo'lsa (AI kalitlari bo'lmasa — bahosiz yopiladi)
    let summary: AiSessionSummary | null = null;
    let weak: string[] = [];
    let score: number | null = null;
    const said = studentTurns.filter((t) => t.role === 'student');
    if (said.length >= 2 && this.configured) {
      const transcript = studentTurns
        .map((t) => `${t.role === 'student' ? 'Student' : 'Dino'}: ${t.textEn}`)
        .join('\n')
        .slice(-12000);
      try {
        const res = await this.claude.json<GradeReply>({
          stableSystem: GRADE_SYSTEM,
          sessionSystem: `Student CEFR level: ${session.level}`,
          messages: [{ role: 'user', content: `Transcript:\n${transcript}` }],
          schema: GRADE_SCHEMA as unknown as Record<string, unknown>,
          maxTokens: 900,
        });
        await this.addTotals(id, { sttSec: 0, ttsChars: 0, ttsModel: '', usage: res.usage, model: res.model });
        if (res.data) {
          score = Math.max(0, Math.min(100, Math.round(Number(res.data.score) || 0)));
          summary = {
            corrections: cleanCorrections(res.data.corrections, 5),
            newWords: cleanWords(res.data.newWords, 6),
            feedback: clip(res.data.feedback, 800),
          };
          weak = (Array.isArray(res.data.weak) ? res.data.weak : [])
            .map((w) => clip(w, 120))
            .filter(Boolean)
            .slice(0, 3);
        }
      } catch (err) {
        this.logger.warn(`AI baho xato: ${(err as Error).message}`);
      }
    }
    if (!summary) {
      // Baho bo'lmasa ham suhbatdagi tuzatishlar va yangi so'zlar yig'iladi
      summary = {
        corrections: said.flatMap((t) => t.corrections ?? []).slice(0, 5),
        newWords: studentTurns.flatMap((t) => t.newWords ?? []).slice(0, 6),
        feedback: '',
      };
    }

    // «Yangi so'zlar» — faqat o'quvchi lug'atida YO'Q so'zlar (V2.2)
    // O'quvchi suhbatda o'zi ishlatgan so'z ham «yangi» emas
    const saidWords = new Set(said.flatMap((t) => (t.textEn ?? '').toLowerCase().split(/[^a-z']+/)).filter(Boolean));
    summary.newWords = summary.newWords.filter((w) => !w.word.toLowerCase().split(/[^a-z']+/).filter(Boolean).every((x) => saidWords.has(x)));
    summary.newWords = await this.unknownWords(session.studentId, summary.newWords).catch(() => summary!.newWords);

    // AI coin bermaydi (2026-12-22, Mehriddin: «AI ni coinga aloqasi bo'lmasin»). `coins_awarded` — eski suhbatlar uchun, endi doim 0.
    const coins = 0;
    // Dars suhbati: mavzuni o'zlashtirish foizi
    summary.pct = session.lessonId ? masteryPct(isLessonState(session.lessonState) ? (session.lessonState as LessonState) : null, score) : null;

    await this.sessions.update(
      { id, endedAt: IsNull() },
      { endedAt: new Date(now), durationSec, score, summary, coinsAwarded: coins, endedReason: reason },
    );
    // Dino daftari — xato suhbat yakunini to'xtatmaydi
    await this.recordProfile(session.studentId, session.lessonId, session.lessonState, weak, summary.pct ?? null).catch((e) =>
      this.logger.warn(`AI daftar yozilmadi: ${(e as Error).message}`),
    );
    // Avtomatik daraja — natija saqlangach (shu suhbat ham hisobga kiradi)
    const change = await this.autoLevel(session.studentId).catch((e) => {
      this.logger.warn(`AI daraja hisoblanmadi: ${(e as Error).message}`);
      return null;
    });
    if (change) {
      await this.sessions.update({ id }, { summary: { ...summary, levelChange: change } });
    }
    return this.result(await this.ownSession(user, id));
  }

  /**
   * Natijadagi «Yangi so'zlar» filtri: o'quvchi lug'atida bor so'zlar (`user_vocabulary_progress`, istalgan holat) va
   * «bilaman» deb belgilaganlari chiqariladi.
   */
  private async unknownWords(userId: string, words: AiNewWord[]): Promise<AiNewWord[]> {
    if (!words.length) return words;
    const keys = [...new Set(words.map((w) => w.word.trim().toLowerCase()))];
    const [rows, kn] = await Promise.all([
      this.ds.query(
        `SELECT DISTINCT LOWER(v.word) AS word
           FROM user_vocabulary_progress p
           JOIN vocabulary_relations r ON r.id = p.pair_id
           JOIN vocabularys v ON v.id = r.vocabulary_id
          WHERE p.user_id = $1 AND LOWER(v.word) = ANY($2)`,
        [userId, keys],
      ) as Promise<{ word: string }[]>,
      this.wordKnowledge(userId),
    ]);
    const have = new Set([...rows.map((r) => r.word), ...kn.known.map((w) => w.toLowerCase())]);
    return words.filter((w) => !have.has(w.word.trim().toLowerCase()));
  }

  /** Tashlab ketilgan (yopilmagan) suhbatlar — yangi suhbat boshlanganda yopiladi, bahosiz va coinsiz */
  private async closeAbandoned(studentId: string) {
    const [rows] = (await this.ds.query(
      `UPDATE ai_sessions SET
          ended_at = COALESCE(last_turn_at, started_at),
          duration_sec = LEAST(active_sec, planned_minutes * 60 + ${AI_GRACE_SEC}),
          ended_reason = 'abandoned'
        WHERE student_id = $1 AND ended_at IS NULL
        RETURNING lesson_id, lesson_state`,
      [studentId],
    )) as [{ lesson_id: string | null; lesson_state: unknown }[], number];
    // Tashlab ketilgan dars ham daftarga (zaif joylarsiz — baho yo'q)
    for (const r of rows ?? []) {
      await this.recordProfile(studentId, r.lesson_id, r.lesson_state, []).catch(() => undefined);
    }
  }

  // ─── Dino daftari (ai_learner_profile) ─────────────────────────────────

  /** Shu darsdan oldingi eng so'nggi AI darsi (mavzusi bor) — isitish va «Farqi» uchun. Token emas, bitta qator. */
  private async prevLesson(userId: string, lessonId: string): Promise<PrevLesson | null> {
    let p = await this.profiles.findOne({ where: { userId } });
    if (!p) p = await this.rebuildProfile(userId);
    const last = p?.lessons?.find((l) => l.lessonId !== lessonId && l.topic);
    return last ? { topic: last.topic, formula: last.formula, weak: last.weak ?? [], pct: last.pct ?? null } : null;
  }

  /**
   * Daftar yo'q (yangi o'quvchi, eski ma'lumot yoki qator o'chgan) — oldingi AI dars suhbatlaridan qayta yig'iladi.
   * Zaif joylar qayta tiklanmaydi (ular faqat yakuniy bahoda yoziladi), qolgani `lesson_state` dan.
   */
  private async rebuildProfile(userId: string): Promise<AiLearnerProfile | null> {
    const rows: { lesson_id: string; lesson_state: unknown }[] = await this.ds.query(
      `SELECT lesson_id, lesson_state FROM ai_sessions
        WHERE student_id = $1 AND lesson_id IS NOT NULL AND lesson_state IS NOT NULL AND ended_at IS NOT NULL
        ORDER BY started_at ASC LIMIT 40`,
      [userId],
    );
    if (!rows.length) return null;
    for (const r of rows) await this.recordProfile(userId, r.lesson_id, r.lesson_state, []).catch(() => undefined);
    return this.profiles.findOne({ where: { userId } });
  }

  /**
   * AVTOMATIK DARAJA (2026-12-22, Mehriddin: «auto aniqlash holatiga o'tish kerak»). Sozlamadagi A1–C1 tanlovi yo'q.
   * Joriy darajadagi oxirgi 3 ta baholangan suhbat (dars suhbatida — mavzu foizi `masteryPct`, erkin suhbatda — baho):
   * o'rtacha ≥ 85 → bir pog'ona yuqori, < 50 → bir pog'ona past. Daraja o'zgargach hisob yangi darajadagi suhbatlardan
   * qaytadan boshlanadi (`ai_sessions.level` bo'yicha) — sakrab ketmaydi. Yangi o'quvchi A1 dan boshlaydi.
   */
  private async autoLevel(userId: string): Promise<{ from: string; to: string } | null> {
    const s = await this.loadSettings(userId);
    const cur = s.level ?? AUTO_LEVEL_START;
    const rows: { score: number | null; lesson_state: unknown; summary: AiSessionSummary | null }[] = await this.ds.query(
      `SELECT score, lesson_state, summary FROM ai_sessions
        WHERE student_id = $1 AND level = $2 AND ended_at IS NOT NULL AND score IS NOT NULL
        ORDER BY started_at DESC LIMIT ${AUTO_LEVEL_WINDOW}`,
      [userId, cur],
    );
    if (rows.length < AUTO_LEVEL_WINDOW) return null;
    const vals = rows.map((r) => r.summary?.pct ?? masteryPct(isLessonState(r.lesson_state) ? r.lesson_state : null, r.score) ?? Number(r.score));
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    const levels = AI_LEVELS as readonly string[];
    const i = Math.max(0, levels.indexOf(cur));
    const next = avg >= AUTO_LEVEL_UP ? levels[Math.min(levels.length - 1, i + 1)] : avg < AUTO_LEVEL_DOWN ? levels[Math.max(0, i - 1)] : cur;
    if (next === cur) return null;
    s.level = next;
    await this.settingsRepo.save(s);
    return { from: cur, to: next };
  }

  /** Suhbat yakunida dars izini daftarga yozish (har dars bitta yozuv, oxirgi 60 ta; shu dars bo'lsa — yangilanadi) */
  private async recordProfile(userId: string, lessonId: string | null, state: unknown, weak: string[], pct: number | null = null) {
    if (!lessonId || !isLessonState(state) || state.stage === 'intro') return;
    const s = state as LessonState;
    const [[l], card] = await Promise.all([
      this.ds.query(`SELECT lesson_name FROM lessons WHERE id = $1`, [lessonId]) as Promise<{ lesson_name: string }[]>,
      this.cards.approvedCard(lessonId),
    ]);
    const t = lessonTrace(s);
    const entry: AiProfileLesson = {
      lessonId,
      title: clip(l?.lesson_name, 120),
      topic: clip(card?.topic, 120),
      formula: clip(card?.formulas?.[0]?.formula || t.formula, 80),
      rule: t.rule,
      board: t.board,
      weak,
      learned: t.learned,
      missed: t.missed,
      pct: pct ?? masteryPct(s, null),
      at: new Date().toISOString(),
    };
    const p = (await this.profiles.findOne({ where: { userId } })) ?? this.profiles.create({ userId, lessons: [], overrides: {} });
    p.lessons = [entry, ...(p.lessons ?? []).filter((x) => x.lessonId !== lessonId)].slice(0, 60);
    await this.profiles.save(p);
  }

  /** Bugun (Toshkent) ishlatilgan FAOL soniyalar — yopilganlar + ochiq suhbatning faol vaqti */
  private async usedSecondsToday(studentId: string): Promise<number> {
    const [{ sec }] = await this.ds.query(
      `SELECT COALESCE(SUM(CASE WHEN ended_at IS NULL
                THEN LEAST(active_sec, planned_minutes * 60 + ${AI_GRACE_SEC})
                ELSE duration_sec END), 0)::int AS sec
         FROM ai_sessions WHERE student_id = $1 AND started_at >= ${TASHKENT_DAY_START}`,
      [studentId],
    );
    return Number(sec) || 0;
  }

  private async assertUnderCap(studentId: string) {
    const cap = this.safetyCapSec;
    if (cap != null && (await this.usedSecondsToday(studentId)) >= cap) {
      throw new HttpException({ code: AI_ERR.safetyCap, message: 'Bugungi AI vaqti tugadi' }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  // ─── O'qish ─────────────────────────────────────────────────────────────

  private async ownSession(user: Requester, id: string): Promise<AiSession> {
    const s = await this.sessions.findOne({ where: { id } });
    if (!s || s.studentId !== user.sub) throw new NotFoundException('Suhbat topilmadi');
    return s;
  }

  private sessionView(s: AiSession) {
    const mood = moodById(s.mood);
    return {
      id: s.id,
      mood: s.mood,
      moodName: mood.nameUz,
      moodEmoji: mood.emoji,
      topicType: s.topicType,
      lessonId: s.lessonId,
      scenario: s.scenario,
      level: s.level,
      voiceGender: s.voiceGender,
      speed: Number(s.speed),
      translate: s.translate,
      correctNow: s.correctNow,
      plannedMinutes: s.plannedMinutes,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      durationSec: s.durationSec,
      activeSec: s.activeSec,
      turnsCount: s.turnsCount,
      studentWords: s.studentWords,
      score: s.score,
      coinsAwarded: s.coinsAwarded,
      endedReason: s.endedReason,
    };
  }

  private dinoView(t: AiTurn, end: boolean) {
    return {
      id: t.id,
      idx: t.idx,
      en: t.textEn,
      uz: t.textUz,
      newWords: t.newWords ?? [],
      refusal: t.refusal,
      end,
      explainUz: (t.meta?.explainUz as string | null | undefined) ?? null,
      item: (t.meta?.item as DinoItem | null | undefined) ?? null,
      mixed: mixedOf(t),
    };
  }

  private turnView(t: AiTurn) {
    return {
      id: t.id,
      idx: t.idx,
      role: t.role,
      en: t.textEn,
      uz: t.textUz,
      corrections: t.corrections ?? [],
      newWords: t.newWords ?? [],
      explainUz: (t.meta?.explainUz as string | null | undefined) ?? null,
      item: (t.meta?.item as DinoItem | null | undefined) ?? null,
      mixed: mixedOf(t),
      createdAt: t.createdAt,
    };
  }

  private async result(s: AiSession) {
    const turns = await this.turns.find({ where: { sessionId: s.id }, order: { idx: 'ASC' } });
    const lesson = s.lessonId ? (await this.ds.query(`SELECT lesson_name FROM lessons WHERE id = $1`, [s.lessonId]))[0] : null;
    return {
      session: { ...this.sessionView(s), lessonTitle: lesson?.lesson_name ?? null },
      summary: s.summary ?? { corrections: [], newWords: [], feedback: '' },
      turns: turns.map((t) => this.turnView(t)),
    };
  }

  /** GET /ai/sessions/:id — natija va transkript (o'z suhbati) */
  async detail(user: Requester, id: string) {
    return this.result(await this.ownSession(user, id));
  }

  /** GET /ai/sessions?page= — tarix (yangi birinchi) */
  async history(user: Requester, pageRaw?: string) {
    const limit = 20;
    const page = Math.max(1, Number(pageRaw) || 1);
    const [rows, [{ total }]] = await Promise.all([
      this.ds.query(
        `SELECT s.*, l.lesson_name FROM ai_sessions s LEFT JOIN lessons l ON l.id = s.lesson_id
          WHERE s.student_id = $1 AND s.ended_at IS NOT NULL
          ORDER BY s.started_at DESC LIMIT $2 OFFSET $3`,
        [user.sub, limit, (page - 1) * limit],
      ),
      this.ds.query(`SELECT COUNT(*)::int AS total FROM ai_sessions WHERE student_id = $1 AND ended_at IS NOT NULL`, [
        user.sub,
      ]),
    ]);
    return {
      items: rows.map((r: any) => {
        const mood = moodById(r.mood);
        return {
          id: r.id,
          mood: r.mood,
          moodName: mood.nameUz,
          moodEmoji: mood.emoji,
          topicType: r.topic_type,
          lessonTitle: r.lesson_name ?? null,
          level: r.level,
          startedAt: r.started_at,
          durationSec: Number(r.duration_sec),
          turnsCount: Number(r.turns_count),
          studentWords: Number(r.student_words),
          score: r.score == null ? null : Number(r.score),
          coinsAwarded: Number(r.coins_awarded),
        };
      }),
      total: Number(total),
      page,
      limit,
    };
  }

  /** GET /ai/stats/week — oxirgi 7 kun (Toshkent): kunlar bo'yicha daqiqa va jami */
  async weekStats(user: Requester) {
    const days: { d: string; sessions: number; sec: number }[] = await this.ds.query(
      `WITH days AS (
         SELECT generate_series(
           (now() AT TIME ZONE 'Asia/Tashkent')::date - 6, (now() AT TIME ZONE 'Asia/Tashkent')::date, interval '1 day')::date AS d
       )
       SELECT to_char(days.d, 'YYYY-MM-DD') AS d,
              COUNT(s.id)::int AS sessions,
              COALESCE(SUM(s.duration_sec), 0)::int AS sec
         FROM days
         LEFT JOIN ai_sessions s ON s.student_id = $1 AND s.ended_at IS NOT NULL
              AND (s.started_at AT TIME ZONE 'Asia/Tashkent')::date = days.d
        GROUP BY days.d ORDER BY days.d`,
      [user.sub],
    );
    const [t] = await this.ds.query(
      `SELECT COUNT(*)::int AS sessions, COALESCE(SUM(duration_sec),0)::int AS sec, COALESCE(SUM(student_words),0)::int AS words,
              ROUND(AVG(score))::int AS avg_score, COALESCE(SUM(coins_awarded),0)::int AS coins
         FROM ai_sessions
        WHERE student_id = $1 AND ended_at IS NOT NULL
          AND started_at >= ${TASHKENT_DAY_START} - interval '6 days'`,
      [user.sub],
    );
    const usedToday = await this.usedSecondsToday(user.sub);
    return {
      days: days.map((d) => ({ date: d.d, sessions: Number(d.sessions), minutes: Math.round(Number(d.sec) / 6) / 10 })),
      totals: {
        sessions: Number(t.sessions),
        minutes: Math.round(Number(t.sec) / 6) / 10,
        words: Number(t.words),
        avgScore: t.avg_score == null ? null : Number(t.avg_score),
        coins: Number(t.coins),
      },
      today: {
        usedMinutes: Math.round(usedToday / 6) / 10,
        safetyCapMinutes: this.safetyCapSec == null ? null : this.safetyCapSec / 60,
      },
    };
  }
}

/**
 * Ekrandagi aralash matn (2026-12-22, Mehriddin): Dino o'zbekcha tushuntirib, inglizcha so'z/savol bilan gapirgan navbat —
 * ovoz nima aytgan bo'lsa, ekranda ham shu. Salomda `meta.mixed`, Claude navbatida `sayUz + en`. Bo'lmasa null (faqat inglizcha).
 */
function mixedOf(t: AiTurn): string | null {
  if (t.role !== 'dino') return null;
  const m = t.meta as { mixed?: string; sayUz?: string } | null;
  if (m?.mixed) return m.mixed;
  if (m?.sayUz) return mixedSpeech(m.sayUz, t.textEn);
  return null;
}

/**
 * Aralash nutq: `en` dagi savolgacha bo'lgan gaplar (reaksiya) → o'zbekcha `sayUz` → `en` dagi savol gap(lar)i.
 * Masalan: «No problem, Bobur!» + «Fe'l kesimli darak gap…» + «Can you say one sentence with study?»
 */
export function mixedSpeech(sayUz: string, en: string): string {
  const parts = en.trim().match(/[^.!?]+[.!?]+["»”]?|\S[^.!?]*$/g) ?? [en];
  let k = parts.length;
  while (k > 0 && /\?["»”]?\s*$/.test(parts[k - 1])) k--;
  // Savol belgisi yo'q («Now try one of your own.») — oxirgi gap topshiriq, u ham oxirida qoladi
  if (k === parts.length && parts.length > 1) k = parts.length - 1;
  const head = parts.slice(0, k).join(' ');
  const tail = parts.slice(k).join(' ');
  return [head, sayUz.trim(), tail].map((x) => x.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ');
}

function sumUsage(a: ClaudeUsage | null, b: ClaudeUsage | null): ClaudeUsage | null {
  if (!a || !b) return a ?? b;
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite };
}
