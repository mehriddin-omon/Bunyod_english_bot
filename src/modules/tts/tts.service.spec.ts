import { createHash } from 'crypto';
import { ElevenLabsClient, TTS_LEGACY_MODEL, TTS_PROFILE_TAG } from './elevenlabs.client';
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

describe('TtsService.spokenForm', () => {
  it("yakka so'z va qisqa ibora — bosh harf + nuqta", () => {
    expect(TtsService.spokenForm('think')).toBe('Think.');
    expect(TtsService.spokenForm(' look  after ')).toBe('Look after.');
    expect(TtsService.spokenForm('the')).toBe('The.');
  });

  it("tinish belgili, uzun yoki harfsiz matn o'zgarmaydi", () => {
    expect(TtsService.spokenForm('Think!')).toBe('Think!');
    expect(TtsService.spokenForm('I like green tea')).toBe('I like green tea');
    expect(TtsService.spokenForm('123')).toBe('123');
  });
});

describe('TtsService kesh kaliti va zaxira', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  const make = (rows: { textHash: string; url: string }[] = []) => {
    const repo = {
      findOne: jest.fn(async ({ where }: any) => rows.find((r) => r.textHash === where.textHash) ?? null),
      find: jest.fn(async () => rows),
    };
    const voices = { voiceIdForSection: jest.fn(async () => 'SECTION_VOICE') };
    const svc = new TtsService(repo as any, new ElevenLabsClient(), voices as any);
    return { svc, repo };
  };
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');

  it('eski flash kaliti formati o\'zgarmagan (orqaga qaytarish keshdan)', () => {
    process.env.ELEVENLABS_MODEL_ID = TTS_LEGACY_MODEL;
    const { svc } = make();
    expect((svc as any).hashOf('think', 'V')).toBe(sha(`V|${TTS_LEGACY_MODEL}|think`));
    expect((svc as any).hashOf('think', 'V', { word: true })).toBe(sha(`V|${TTS_LEGACY_MODEL}|think`));
  });

  it("yangi profil — model, profil versiyasi va lug'at belgisi kalitda", () => {
    delete process.env.ELEVENLABS_MODEL_ID;
    const { svc } = make();
    expect((svc as any).hashOf('think', 'V')).toBe(sha(`V|eleven_multilingual_v2|${TTS_PROFILE_TAG}|think`));
    expect((svc as any).hashOf('think', 'V', { word: true })).toBe(sha(`V|eleven_multilingual_v2|${TTS_PROFILE_TAG}:w|think`));
  });

  it("o'quvchiga yangi fayl yo'q bo'lsa — eski flash fayl beriladi", async () => {
    delete process.env.ELEVENLABS_MODEL_ID;
    process.env.ELEVENLABS_API_KEY = 'k';
    process.env.ELEVENLABS_VOICE_ID = 'SECTION_VOICE';
    const oldHash = sha(`SECTION_VOICE|${TTS_LEGACY_MODEL}|think`);
    const { svc } = make([{ textHash: oldHash, url: '/uploads/tts/old.mp3' }]);
    const res = await svc.lookup({ sub: 'u', role: 'student' }, 'think', 'vocabulary');
    expect(res).toEqual({ url: '/uploads/tts/old.mp3', words: undefined, status: 'ready' });
  });
});
