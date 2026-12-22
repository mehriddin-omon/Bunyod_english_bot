import { AI_SCENARIOS } from './ai.constants';

/**
 * PROFESSOR DINO — tayyor salom gaplari (2026-12-22).
 * Suhbat boshida Claude'ga so'rov KETMAYDI: salom shu qoliplardan yasaladi, ovozi esa keshdan
 * (`AiService.greetingAudio` — matn + ovoz + tezlik bo'yicha bir marta yaratiladi). Claude birinchi marta
 * o'quvchining birinchi gapidan keyin ishlaydi; salom tarixda 0-navbat bo'lib turadi.
 * Qoliplarda {name} — ism (bo'lmasa olib tashlanadi), {w1}/{w2} — dars so'zlari.
 */

interface Tpl {
  en: string;
  uz: string;
}

/** Kayfiyat bo'yicha salom (birinchi qism) */
const HELLO: Record<string, Tpl> = {
  dostona: { en: 'Hi {name}! I am Professor Dino, your English friend.', uz: "Salom {name}! Men Professor Dinoman, ingliz tili do'stingman." },
  qatiy: { en: 'Hello {name}. I am Professor Dino. Let us work carefully today.', uz: "Salom {name}. Men Professor Dinoman. Bugun diqqat bilan ishlaymiz." },
  hazilkash: { en: 'Hi {name}! Professor Dino is here, and I promise I do not bite.', uz: "Salom {name}! Professor Dino keldi, va'da beraman, tishlamayman." },
  sabrli: { en: 'Hello {name}. I am Professor Dino. We will go slowly, step by step.', uz: "Salom {name}. Men Professor Dinoman. Sekin, qadamma-qadam boramiz." },
  imtihonchi: { en: 'Good day, {name}. I am Professor Dino, your speaking examiner today.', uz: "Xayrli kun, {name}. Men Professor Dinoman, bugun gapirish bo'yicha imtihonchingman." },
  motivator: { en: 'Hi {name}! I am Professor Dino, and I believe in you!', uz: "Salom {name}! Men Professor Dinoman, men senga ishonaman!" },
  talabchan: { en: 'Hello {name}. I am Professor Dino. I expect your best English today.', uz: "Salom {name}. Men Professor Dinoman. Bugun eng yaxshi inglizchangni kutaman." },
};

/** Birinchi savol — dars mavzusi bo'yicha (dars so'zlari bor bo'lsa) */
const LESSON_WORDS_Q: Tpl = {
  en: 'Today we practise {lesson}. One of our words is "{w1}". Can you make a short sentence with "{w1}"?',
  uz: 'Bugun {lesson} ni mashq qilamiz. So\'zlarimizdan biri — "{w1}". "{w1}" bilan qisqa gap tuza olasanmi?',
};
/** Dars so'zlari yo'q bo'lsa */
const LESSON_Q: Tpl = {
  en: 'Today we practise {lesson}. Tell me, what did you learn in this lesson?',
  uz: "Bugun {lesson} ni mashq qilamiz. Aytchi, bu darsda nimani o'rganding?",
};
/** Erkin suhbat */
const FREE_Q: Tpl = { en: 'How are you today?', uz: 'Bugun ahvoling qanday?' };
const EXAM_Q: Tpl = { en: 'First question: can you tell me a little about yourself?', uz: "Birinchi savol: o'zing haqingda biroz gapirib bera olasanmi?" };

/** Rolli o'yin — sahna boshidagi gap (Dino o'z rolida) */
const SCENE: Record<string, Tpl> = {
  shop: { en: 'Welcome to our shop! What are you looking for today?', uz: "Do'konimizga xush kelibsan! Bugun nima qidiryapsan?" },
  airport: { en: 'Good morning! May I see your passport and ticket, please?', uz: "Xayrli tong! Pasporting va chiptangni ko'rsam bo'ladimi?" },
  hotel: { en: 'Good evening and welcome! Do you have a reservation?', uz: 'Xayrli kech, xush kelibsan! Senda bron bormi?' },
  restaurant: { en: 'Hello and welcome! Are you ready to order?', uz: 'Salom, xush kelibsan! Buyurtma berishga tayyormisan?' },
  doctor: { en: 'Hello, please sit down. What seems to be the problem today?', uz: "Salom, o'tiring. Bugun seni nima bezovta qilyapti?" },
};

export interface GreetingInput {
  moodId: string;
  name?: string | null;
  lessonTitle?: string | null;
  lessonWords?: string[];
  /** Bosqichli dars rejimi: shu so'zlar o'rganiladi (salomda e'lon qilinadi) */
  lessonItems?: string[];
  /** Metodika kartasi bo'lsa — grammatika mavzusi (avval qoida, keyin doska, keyin so'zlar) */
  grammarTopic?: string | null;
  scenario?: string | null;
  /** Birinchi suhbat — tanishtirish («I am Professor Dino…») faqat shunda (V2.2) */
  firstEver?: boolean;
  /** Dars bo'limlari holati (getLesson → sections): salomda «qaysi mashqlarni ishladingiz» tekshiruvi */
  sections?: { type: string; completed: boolean }[];
  /** Dars videolari: o'quvchi ko'rganmi */
  videos?: { watched: boolean }[];
  /** A1–B1: salom aralash (o'zbekcha holat + inglizcha savol) */
  mixed?: boolean;
}

/** Bo'lim nomlari: inglizcha matn va o'zbekcha matn uchun */
const SECTION_NAMES: Record<string, { en: string; uz: string }> = {
  grammar: { en: 'grammar', uz: 'grammatika' },
  reading: { en: 'reading', uz: 'reading' },
  listening: { en: 'listening', uz: 'listening' },
  quiz: { en: 'the test', uz: 'test' },
  vocabulary: { en: 'vocabulary', uz: "lug'at" },
};

function joinList(xs: string[], and: string): string {
  return xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} ${and} ${xs[xs.length - 1]}`;
}

/**
 * Dars suhbati boshidagi tekshiruv (2026-12-22, Mehriddin): reja e'lon qilinmaydi — Dino avval o'quvchi darsda
 * nimani ishlaganini aytadi va videoni so'raydi. Ma'lumot serverdan (getLesson bo'limlari, lesson_video_views).
 */
function lessonCheckIn(p: GreetingInput): { st: Tpl; q: Tpl } {
  const secs = (p.sections ?? []).filter((s) => SECTION_NAMES[s.type]);
  const done = secs.filter((s) => s.completed).map((s) => SECTION_NAMES[s.type]);
  const todo = secs.filter((s) => !s.completed).map((s) => SECTION_NAMES[s.type]);
  let st: Tpl = { en: '', uz: '' };
  if (secs.length && !todo.length) {
    st = { en: 'You finished all the exercises in this lesson.', uz: 'Darsdagi hamma mashqlarni ishlabsan.' };
  } else if (done.length) {
    st = {
      en: `You did ${joinList(done.map((d) => d.en), 'and')}, but ${joinList(todo.map((d) => d.en), 'and')} ${todo.length > 1 ? 'are' : 'is'} not finished yet.`,
      uz: `${cap(joinList(done.map((d) => d.uz), 'va'))} mashqlarini ishlabsan, ${joinList(todo.map((d) => d.uz), 'va')} hali qolgan.`,
    };
  } else if (secs.length) {
    st = { en: 'You have not done the lesson exercises yet.', uz: 'Dars mashqlarini hali ishlamabsan.' };
  }
  const vids = p.videos ?? [];
  let q: Tpl;
  if (vids.length && !vids.some((v) => v.watched)) q = { en: 'Did you watch the lesson video?', uz: "Dars videosini ko'rdingmi?" };
  else if (vids.length) q = { en: 'You watched the lesson video. What was it about?', uz: "Dars videosini ko'ribsan. U nima haqida edi?" };
  else q = { en: 'Shall we start?', uz: 'Boshlaymizmi?' };
  return { st, q };
}

function cap(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** Ism faqat oddiy harflar bo'lsa (TTS va kesh uchun); bo'lmasa salom ismsiz */
function safeName(name?: string | null): string {
  const n = (name ?? '').trim().split(/\s+/)[0] ?? '';
  return /^[\p{L}'’-]{2,20}$/u.test(n) ? n : '';
}

/** Dars so'zi — qisqa va TTS uchun xavfsiz */
function safeWord(w?: string): string {
  const s = (w ?? '').trim();
  return s && s.length <= 30 && /^[\p{L}\d '’-]+$/u.test(s) ? s : '';
}

function fill(t: Tpl, v: Record<string, string>): Tpl {
  const apply = (s: string) =>
    s
      .replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '')
      .replace(/\s+([!,.?])/g, '$1') // ism bo'sh qolganda «Hi !» → «Hi!»
      .replace(/,\s*([.!?])/g, '$1') // «Good day, .» → «Good day.»
      .replace(/\s{2,}/g, ' ')
      .trim();
  return { en: apply(t.en), uz: apply(t.uz) };
}

/**
 * Tayyor salom: {en, uz}. Rolli o'yinda sahna gapi, darsda — dars so'zi bo'yicha savol.
 * `spokenUz` (2026-12-22) — grammatika mavzuli darsda ovoz uchun: salom, o'zbekcha reja, keyin inglizcha (o'zbekcha aralash).
 */
export function buildGreeting(p: GreetingInput): Tpl & { spokenUz?: string } {
  const name = safeName(p.name);
  if (p.moodId === 'rolli') {
    const sc = AI_SCENARIOS.find((s) => s.id === p.scenario) ?? AI_SCENARIOS[0];
    const intro = fill({ en: "Hi {name}! Let's play a scene.", uz: "Salom {name}! Kel, sahna o'ynaymiz." }, { name });
    const scene = SCENE[sc.id] ?? SCENE.shop;
    return { en: `${intro.en} ${scene.en}`, uz: `${intro.uz} ${scene.uz}` };
  }
  const full = fill(HELLO[p.moodId] ?? HELLO.dostona, { name });
  // Tanishtirish faqat birinchi suhbatda; keyin — faqat «Salom, {name}!»
  const first = (t: string) => (t.match(/^.*?[.!?](\s|$)/)?.[0] ?? t).trim();
  const hello = p.firstEver === false ? { en: first(full.en), uz: first(full.uz) } : full;
  if (p.lessonTitle) {
    // Dars suhbati: qisqa salom (kayfiyat salomining birinchi gapi) + darsdagi holat + video savoli.
    // Reja (qoida, doska, so'zlar) har safar e'lon qilinmaydi — Dino birinchi javobdan keyin darhol boshlaydi.
    const short = (t: string) => (t.match(/^.*?[.!?](\s|$)/)?.[0] ?? t).trim();
    const h = { en: short(hello.en), uz: short(hello.uz) };
    const { st, q } = lessonCheckIn(p);
    const join = (...xs: string[]) => xs.join(' ').replace(/\s+/g, ' ').trim();
    const out: Tpl & { spokenUz?: string } = { en: join(h.en, st.en, q.en), uz: join(h.uz, st.uz, q.uz) };
    // Aralash (A1–B1): inglizcha salom, holat o'zbekcha, savol inglizcha
    if (p.mixed && st.uz) out.spokenUz = join(h.en, st.uz, q.en);
    return out;
  }
  let q: Tpl;
  const items = (p.lessonItems ?? []).map(safeWord).filter(Boolean);
  const topic = (p.grammarTopic ?? '').replace(/[{}[\]<>\\]/g, '').trim().slice(0, 60);
  if (p.lessonTitle && topic && /^[\p{L}\d '’/&(),.-]+$/u.test(topic)) {
    q = fill(
      items.length
        ? {
            en: `Today we will learn {topic}: first the rule, then we will build sentences, and then new words, starting with ${items.length}. Are you ready?`,
            uz: `Bugun «{topic}» mavzusini o'rganamiz: avval qoida, keyin gap tuzamiz, so'ng yangi so'zlar (avval ${items.length} ta). Tayyormisan?`,
          }
        : {
            en: 'Today we will learn {topic}: first the rule, then we will build sentences together. Are you ready?',
            uz: "Bugun «{topic}» mavzusini o'rganamiz: avval qoida, keyin birga gap tuzamiz. Tayyormisan?",
          },
      { topic },
    );
  } else if (p.lessonTitle && items.length) {
    const lesson = p.lessonTitle.replace(/[{}[\]<>\\]/g, '').trim().slice(0, 60);
    const list = items.join(', ');
    q = fill(
      {
        en: `Today in {lesson} we will start with ${items.length} words: {list}. I will teach them one by one, and we can learn more if we have time. Are you ready?`,
        uz: `Bugun {lesson} da avval ${items.length} ta so'z o'rganamiz: {list}. Birma-bir o'rgataman, vaqt bo'lsa yana qo'shamiz. Tayyormisan?`,
      },
      { lesson, list },
    );
  } else if (p.lessonTitle) {
    const lesson = p.lessonTitle.replace(/[{}[\]<>\\]/g, '').trim().slice(0, 60);
    const words = (p.lessonWords ?? []).slice(0, 10).map(safeWord).filter(Boolean);
    const w1 = words.length ? words[Math.floor(Math.random() * words.length)] : '';
    q = fill(w1 ? LESSON_WORDS_Q : LESSON_Q, { lesson, w1 });
  } else {
    q = p.moodId === 'imtihonchi' ? EXAM_Q : FREE_Q;
  }
  const out: Tpl & { spokenUz?: string } = { en: `${hello.en} ${q.en}`, uz: `${hello.uz} ${q.uz}` };
  if (p.lessonTitle && q.uz.startsWith('Bugun')) {
    // Aralash matn (ekranda ham, ovozda ham): inglizcha salom + o'zbekcha reja (so'zlar inglizcha) + inglizcha savol
    out.spokenUz = `${hello.en} ${q.uz.replace(/\s*Tayyormisan\?\s*$/, '')} Are you ready?`;
  }
  return out;
}

/**
 * DARS SALOMI, V2 (2026-12-22, Mehriddin): «Salom, Bobur! Bugun 1-dars: olmoshlar va to be. Videoni ko'rding, mashqlar 70%.
 * Boshlaymizmi?» — salom (tanishtirish faqat o'quvchining BIRINCHI suhbatida) + dars + holat (video, mashq foizi) + bitta savol.
 * Video ko'rilmagan bo'lsa — faqat tavsiya. A1–A2: o'zbekcha (ekranda va ovozda); B1+: inglizcha (`uz` — tarjima).
 */
export interface LessonGreetingInput {
  name?: string | null;
  lessonTitle: string;
  /** Karta mavzusi (bo'lmasa — dars nomi) */
  topic?: string | null;
  /** Gapirish darajasi (`effectiveLevel`) */
  level: string;
  firstEver: boolean;
  videos: { watched: boolean; percent: number }[];
  /** Dars bo'limlari o'rtacha foizi (getLesson → sections), noma'lum — null */
  exercisePct: number | null;
}

export function lessonGreeting(p: LessonGreetingInput): { en: string; uz: string; mixed: boolean } {
  const name = safeName(p.name);
  const no = p.lessonTitle.match(/(\d+)/)?.[1];
  const clean = (s: string) => s.replace(/[{}[\]<>\\"«»]/g, '').replace(/\s+/g, ' ').trim().slice(0, 70);
  const parts = clean(p.topic || '').split(/\s*[/|;]\s*/).filter(Boolean);
  const topicList = (and: string) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} ${and} ${parts[parts.length - 1]}` : (parts[0] ?? ''));
  const lessonUz = no ? `${no}-dars` : clean(p.lessonTitle);
  const lessonEn = no ? `Lesson ${no}` : clean(p.lessonTitle);
  const vids = p.videos;
  const watched = vids.length > 0 && vids.every((v) => v.watched);
  const maxPct = Math.max(0, ...vids.map((v) => v.percent));
  const ex = p.exercisePct;

  const uz: string[] = [name ? `Salom, ${name}!` : 'Salom!'];
  const en: string[] = [name ? `Hi, ${name}!` : 'Hi!'];
  if (p.firstEver) {
    uz.push("Men Professor Dino, ingliz tili o'qituvchingman.");
    en.push("I'm Professor Dino, your English teacher.");
  }
  uz.push(`Bugun ${lessonUz}${parts.length ? `: ${topicList('va')}` : ''}.`);
  en.push(`Today: ${lessonEn}${parts.length ? ` — ${topicList('and')}` : ''}.`);
  const stUz: string[] = [];
  const stEn: string[] = [];
  if (vids.length) {
    if (watched) {
      stUz.push("videoni ko'rding");
      stEn.push('you watched the video');
    } else if (maxPct > 0) {
      stUz.push(`videoni ${maxPct}% ko'rding`);
      stEn.push(`you watched ${maxPct}% of the video`);
    }
  }
  if (ex != null) {
    stUz.push(ex > 0 ? `mashqlar ${ex}%` : 'mashqlarni hali boshlamading');
    stEn.push(ex > 0 ? `exercises ${ex}%` : "you haven't started the exercises yet");
  }
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  if (stUz.length) {
    uz.push(`${cap(stUz.join(', '))}.`);
    en.push(`${cap(stEn.join(', '))}.`);
  }
  if (vids.length && !watched) {
    uz.push("Dars videosini suhbatdan keyin to'liq ko'rib chiq.");
    en.push('Watch the lesson video after our chat.');
  }
  uz.push('Boshlaymizmi?');
  en.push('Shall we start?');
  const mixed = p.level === 'A1' || p.level === 'A2';
  return { en: en.join(' '), uz: uz.join(' '), mixed };
}
