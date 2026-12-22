/* eslint-disable no-console */
/**
 * PROFESSOR DINO — lokal sinov (2026-12-21). Bazaga va serverga tegmaydi: LOKAL backend'ga so'rov yuboradi.
 *
 * Oldin: backend/.env da AI_ENABLED=true, ANTHROPIC_API_KEY, ELEVENLABS_API_KEY (yoki ELEVENLABS_STUDENT_API_KEY),
 *        backend ishlab turgan bo'lsin (npm run start:dev).
 *
 * Ishga tushirish (backend papkasida, Git Bash):
 *   AI_SMOKE_USER=student017 AI_SMOKE_PASSWORD=parol npx ts-node scripts/ai-smoke.ts C:/yol/ovoz.m4a [ikkinchi.m4a ...]
 *   (yoki AI_SMOKE_TOKEN=<accessToken> — login o'rniga)
 *   AI_SMOKE_URL — standart http://localhost:2003/api/v1
 *
 * Har fayl bitta navbat: start → turn (har fayl) → end. Har bosqich vaqti chiqariladi, Dino javoblari
 * `scripts/ai-smoke-out/` ga mp3 bo'lib yoziladi (eshitib ko'rish uchun).
 */
import * as fs from 'fs';
import * as path from 'path';

const BASE = (process.env.AI_SMOKE_URL || 'http://localhost:2003/api/v1').replace(/\/$/, '');
const OUT = path.join(__dirname, 'ai-smoke-out');

type Json = Record<string, any>;

async function call(method: string, url: string, token: string | null, body?: Json | FormData): Promise<Json> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const t = Date.now();
  const res = await fetch(`${BASE}${url}`, { method, headers, body: payload });
  const json = (await res.json().catch(() => ({}))) as Json;
  const ms = Date.now() - t;
  if (!res.ok || (json.statusCode && json.statusCode >= 400)) {
    throw new Error(`${method} ${url} → ${res.status} ${json.code ?? ''} ${json.message ?? ''}`);
  }
  return { ...(json.data ?? json), _ms: ms };
}

function saveAudio(name: string, audio: Json | null) {
  if (!audio?.base64) return '(ovoz yo\'q)';
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, name);
  fs.writeFileSync(file, Buffer.from(audio.base64, 'base64'));
  return file;
}

function mimeOf(file: string) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.webm') return 'audio/webm';
  return 'audio/mp4';
}

async function main() {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.log('Foydalanish: npx ts-node scripts/ai-smoke.ts <ovoz.m4a> [boshqa.m4a ...]');
    process.exit(1);
  }
  for (const f of files) if (!fs.existsSync(f)) throw new Error(`Fayl topilmadi: ${f}`);

  const cfg = await call('GET', '/ai/config', null);
  console.log(`AI yoqilganmi: ${cfg.enabled ? 'ha' : "YO'Q (AI_ENABLED / kalitlarni tekshiring)"}`);

  let token = process.env.AI_SMOKE_TOKEN || null;
  if (!token) {
    const username = process.env.AI_SMOKE_USER;
    const password = process.env.AI_SMOKE_PASSWORD;
    if (!username || !password) throw new Error('AI_SMOKE_USER va AI_SMOKE_PASSWORD (yoki AI_SMOKE_TOKEN) kerak');
    token = (await call('POST', '/auth/login', null, { username, password })).accessToken;
  }

  const start = await call('POST', '/ai/sessions', token, { topicType: 'free', consent: true, minutes: 5 });
  console.log('\n— START', `${start._ms} ms (server: llm ${start.timings.llmMs} ms, tts ${start.timings.ttsMs} ms)`);
  console.log(`  Dino: ${start.dino.en}\n  UZ:   ${start.dino.uz}`);
  console.log(`  mp3:  ${saveAudio('00-salom.mp3', start.audio)}`);
  const sessionId = start.session.id;

  for (let i = 0; i < files.length; i++) {
    const buf = fs.readFileSync(files[i]);
    const form = new FormData();
    form.append('sessionId', sessionId);
    form.append('audio', new Blob([new Uint8Array(buf)], { type: mimeOf(files[i]) }), path.basename(files[i]));
    try {
      const r = await call('POST', '/ai/chat/turn', token, form);
      const t = r.timings;
      console.log(
        `\n— NAVBAT ${i + 1}`,
        `${r._ms} ms (server: stt ${t.sttMs} · llm ${t.llmMs} · tts ${t.ttsMs} · jami ${t.totalMs} ms)`,
      );
      console.log(`  Siz:  ${r.student.text}`);
      for (const c of r.student.corrections ?? []) console.log(`  ✎ ${c.wrong} → ${c.right} (${c.explainUz})`);
      console.log(`  Dino: ${r.dino.en}\n  UZ:   ${r.dino.uz}`);
      console.log(`  mp3:  ${saveAudio(`${String(i + 1).padStart(2, '0')}-dino.mp3`, r.audio)}`);
    } catch (err) {
      console.log(`\n— NAVBAT ${i + 1} XATO: ${(err as Error).message}`);
    }
  }

  const end = await call('POST', `/ai/sessions/${sessionId}/end`, token, { reason: 'student' });
  console.log(`\n— YAKUN ${end._ms} ms · ball: ${end.session.score ?? '—'} · coin: ${end.session.coinsAwarded}`);
  if (end.summary?.feedback) console.log(`  ${end.summary.feedback}`);
  for (const c of end.summary?.corrections ?? []) console.log(`  ✎ ${c.wrong} → ${c.right}`);
  for (const w of end.summary?.newWords ?? []) console.log(`  + ${w.word} — ${w.uz}`);
}

main().catch((err) => {
  console.error(`\nXATO: ${(err as Error).message}`);
  process.exit(1);
});
