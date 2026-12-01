import { ElevenLabsClient } from './elevenlabs.client';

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
