/**
 * BIR MARTALIK: matnlar ro'yxati uchun talaffuzni oldindan yaratish (2026-12-01) — serverdagi TtsService orqali
 * (o'sha kesh: `tts_audio` + `uploads/tts`), ZAXIRA ovozda (`ELEVENLABS_VOICE_ID`) yoki `--section`.
 * Kalit ekranga chiqarilmaydi. Kredit limiti (quota) xatosida DARHOL to'xtaydi.
 *
 *   npx ts-node -r tsconfig-paths/register scripts/tts-pregenerate.ts <texts.json> [--section reading] [--dry]
 *   (backend papkasidan ishga tushiriladi — fayllar `uploads/tts` ga yoziladi)
 */
import * as dotenv from 'dotenv';
dotenv.config();
import * as fs from 'fs';
import { AppDataSource } from '../src/database/data-source';
import { TtsAudio } from '../src/common/core/entitys/tts-audio.entity';
import { ElevenLabsClient } from '../src/modules/tts/elevenlabs.client';
import { TtsService } from '../src/modules/tts/tts.service';

const CONCURRENCY = 4;

async function main() {
  const [file] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const dry = process.argv.includes('--dry');
  if (!file) throw new Error('matnlar JSON fayli berilmagan');
  const texts: string[] = JSON.parse(fs.readFileSync(file, 'utf8'));

  await AppDataSource.initialize();
  const repo = AppDataSource.getRepository(TtsAudio);
  const eleven = new ElevenLabsClient();
  if (!eleven.configured) throw new Error('ElevenLabs kaliti yoki ovozi sozlanmagan');

  // Kredit limiti xatosini ushlash: speak xatosini eslab qolamiz (ensure uni yutib yuboradi)
  let fatal: string | null = null;
  const speak = eleven.speak.bind(eleven);
  eleven.speak = async (text: string, voiceId?: string) => {
    try {
      return await speak(text, voiceId);
    } catch (e) {
      const msg = (e as Error).message;
      if (/quota|limit|credits|401|402|429/i.test(msg)) fatal = msg.replace(/sk_[A-Za-z0-9]+/g, 'sk_***').slice(0, 200);
      throw e;
    }
  };
  const voices = { voiceIdForSection: async () => null } as any;
  const tts = new TtsService(repo, eleven, voices);

  const voiceId = eleven.voiceId;
  const unique = [...new Set(texts.map((t) => TtsService.normalize(t)).filter(Boolean))];
  let have = 0;
  const todo: string[] = [];
  for (const t of unique) {
    if (await tts.find(t)) have++;
    else todo.push(t);
  }
  const chars = todo.reduce((n, t) => n + t.length, 0);
  console.log(`Matnlar: ${unique.length}, bor: ${have}, yaratiladi: ${todo.length} (${chars} belgi, ~${Math.ceil(chars / 2)} kredit)`);
  if (dry) return;

  let ok = 0;
  let failed = 0;
  let used = 0;
  let next = 0;
  const failedTexts: string[] = [];
  const worker = async () => {
    while (next < todo.length && !fatal) {
      const t = todo[next++];
      const row = await tts.ensure(t, null, voiceId);
      if (row) {
        ok++;
        used += t.length;
      } else {
        failed++;
        failedTexts.push(t);
      }
      if ((ok + failed) % 50 === 0) console.log(`  ${ok + failed}/${todo.length}…`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.log(`Yaratildi: ${ok} (${used} belgi, ~${Math.ceil(used / 2)} kredit), xato: ${failed}`);
  if (fatal) console.log(`TO'XTATILDI — ElevenLabs: ${fatal}`);
  if (failedTexts.length) console.log('Xato bo’lganlar (birinchi 15):\n  ' + failedTexts.slice(0, 15).join('\n  '));
}

main()
  .catch((e) => {
    console.error('XATO:', (e as Error).message.replace(/sk_[A-Za-z0-9]+/g, 'sk_***'));
    process.exitCode = 1;
  })
  .finally(() => AppDataSource.isInitialized && AppDataSource.destroy());
