import { ElevenLabsClient, TTS_DEFAULT_MODEL, TTS_LEGACY_MODEL, TTS_VOICE_SETTINGS } from './elevenlabs.client';

describe('ElevenLabsClient.keyFor', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it("maxsus kalit bo'lmasa — ELEVENLABS_API_KEY", () => {
    process.env.ELEVENLABS_API_KEY = 'base';
    delete process.env.ELEVENLABS_TEACHER_API_KEY;
    delete process.env.ELEVENLABS_STUDENT_API_KEY;
    const c = new ElevenLabsClient();
    expect(c.keyFor('teacher')).toBe('base');
    expect(c.keyFor('student')).toBe('base');
  });

  it('maxsus kalit bor bo\'lsa — o\'shasi', () => {
    process.env.ELEVENLABS_API_KEY = 'base';
    process.env.ELEVENLABS_TEACHER_API_KEY = ' teacher ';
    process.env.ELEVENLABS_STUDENT_API_KEY = 'student';
    const c = new ElevenLabsClient();
    expect(c.apiKey).toBe('teacher');
    expect(c.keyFor('student')).toBe('student');
  });
});

describe('ElevenLabsClient profil', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('standart — multilingual_v2 + sozlamalar + language_code en', () => {
    delete process.env.ELEVENLABS_MODEL_ID;
    const c = new ElevenLabsClient();
    expect(c.modelId).toBe(TTS_DEFAULT_MODEL);
    expect(c.requestBody('Think.')).toEqual({
      text: 'Think.',
      model_id: 'eleven_multilingual_v2',
      language_code: 'en',
      voice_settings: TTS_VOICE_SETTINGS,
    });
  });

  it('eski flash rejimi — sozlamasiz (avvalgidek)', () => {
    process.env.ELEVENLABS_MODEL_ID = TTS_LEGACY_MODEL;
    const c = new ElevenLabsClient();
    expect(c.legacyMode).toBe(true);
    expect(c.requestBody('think')).toEqual({ text: 'think', model_id: TTS_LEGACY_MODEL, language_code: 'en' });
  });
});
