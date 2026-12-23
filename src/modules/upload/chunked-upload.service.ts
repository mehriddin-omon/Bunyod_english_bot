import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { createWriteStream } from 'fs';
import * as fs from 'fs/promises';
import { join } from 'path';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';

/**
 * Katta videoni bo'laklab yuklash (2026-12-23).
 *
 * Bitta so'rovda yuklangan 2 GB video sekin internetda soatlab ketadi: so'rov chegarasiga (Node `requestTimeout`)
 * urilib uziladi va 0 dan boshlanadi. Bu yerda har 5 MB — alohida qisqa so'rov, uzilsa faqat yetib kelmagan bo'lak qaytadan ketadi.
 *
 * Holat bazada emas, diskda: `uploads/.parts/<id>/`
 *   meta.json  — kim, qaysi fayl, hajmi;
 *   data       — to'liq hajmli fayl, har bo'lak o'z joyiga yoziladi (oxirida birlashtirish/nusxalash yo'q);
 *   <n>.ok     — n-bo'lak to'liq yozilgan;
 *   done.json  — yakunlangan, tayyor manzil (yakunlash javobi yo'qolib qaytadan so'ralsa ham ishlaydi).
 * `.parts` nuqta bilan boshlanadi — `/uploads` statik tarqatishida ko'rinmaydi.
 */

export const PART_SIZE = 5 * 1024 * 1024;
export const MAX_VIDEO_SIZE = 5 * 1024 * 1024 * 1024;
/** Shuncha vaqt yangi bo'lak kelmasa, chala yuklash o'chiriladi */
const STALE_MS = 3 * 24 * 60 * 60 * 1000;
const CLEAN_EVERY_MS = 6 * 60 * 60 * 1000;
/** Baza va loglar uchun diskda doim qoladigan joy */
const DISK_RESERVE = 2 * 1024 * 1024 * 1024;

const VIDEO_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/ogg': '.ogv',
  'video/quicktime': '.mov',
};

interface Meta {
  userId: string;
  name: string;
  size: number;
  mime: string;
  lastModified: number;
}

export interface UploadState {
  id: string;
  size: number;
  partSize: number;
  received: number[];
}

const ID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

@Injectable()
export class ChunkedUploadService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChunkedUploadService.name);
  private readonly uploads = join(process.cwd(), 'uploads');
  private readonly root = join(this.uploads, '.parts');
  private timer?: NodeJS.Timeout;

  async onModuleInit(): Promise<void> {
    await fs.mkdir(this.root, { recursive: true });
    await this.cleanStale();
    this.timer = setInterval(() => void this.cleanStale(), CLEAN_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Yangi yuklash yoki shu odamning shu faylni chala qolgan yuklashi (davom ettirish) */
  async start(input: Meta): Promise<UploadState> {
    if (!VIDEO_EXT[input.mime]) {
      throw new BadRequestException('Faqat video fayllar qabul qilinadi (mp4, webm, ogg, mov)');
    }
    let pending = 0;
    for (const id of await this.ids()) {
      const meta = await this.readMeta(id);
      if (!meta || (await this.readDone(id))) continue;
      const same =
        meta.userId === input.userId &&
        meta.name === input.name &&
        meta.size === input.size &&
        meta.mime === input.mime &&
        meta.lastModified === input.lastModified;
      if (same) return this.state(id, meta);
      pending += this.remaining(meta, await this.received(id));
    }

    const disk = await fs.statfs(this.uploads);
    const free = disk.bavail * disk.bsize - pending - DISK_RESERVE;
    if (free < input.size) {
      throw new ConflictException("Serverda bu video uchun joy yetmaydi. Videoni siqing yoki eski videolarni o'chiring.");
    }

    const id = randomUUID();
    await fs.mkdir(this.dir(id), { recursive: true });
    const file = await fs.open(this.path(id, 'data'), 'w');
    try {
      await file.truncate(input.size);
    } finally {
      await file.close();
    }
    await fs.writeFile(this.path(id, 'meta.json'), JSON.stringify(input));
    return this.state(id, input);
  }

  async status(userId: string, id: string): Promise<UploadState> {
    return this.state(id, await this.own(userId, id));
  }

  /** Bitta bo'lak: xotiraga yig'ilmaydi, to'g'ridan-to'g'ri fayldagi o'z joyiga yoziladi */
  async writePart(userId: string, id: string, n: number, body: Readable): Promise<{ part: number }> {
    const meta = await this.own(userId, id);
    if (!Number.isInteger(n) || n < 0 || n >= this.partCount(meta.size)) throw new BadRequestException("Noto'g'ri bo'lak raqami");
    const expected = this.partBytes(meta.size, n);

    let got = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        got += chunk.length;
        // Ortiqcha bayt qo'shni bo'lakni buzmasin — yozilishidan oldin to'xtatiladi
        if (got > expected) cb(new BadRequestException("Bo'lak hajmi noto'g'ri"));
        else cb(null, chunk);
      },
    });
    try {
      await pipeline(body, limit, createWriteStream(this.path(id, 'data'), { flags: 'r+', start: n * PART_SIZE }));
    } catch (e) {
      // Teacher interneti uzilishi — oddiy hol, server xatosi sifatida logga yozilmaydi
      if ((e as NodeJS.ErrnoException).code === 'ECONNRESET') throw new BadRequestException("Bo'lak to'liq kelmadi");
      throw e;
    }
    if (got !== expected) throw new BadRequestException("Bo'lak to'liq kelmadi");
    await fs.writeFile(this.path(id, `${n}.ok`), '');
    return { part: n };
  }

  async complete(userId: string, id: string): Promise<{ url: string }> {
    const meta = await this.own(userId, id);
    let done = await this.readDone(id);
    if (!done) {
      const received = await this.received(id);
      if (received.length !== this.partCount(meta.size)) throw new ConflictException("Hamma bo'laklar hali kelmagan");
      const name = `${Date.now()}-${Math.round(Math.random() * 1e9)}${VIDEO_EXT[meta.mime]}`;
      done = { url: `/uploads/videos/${name}` };
      await fs.writeFile(this.path(id, 'done.json'), JSON.stringify(done));
    }
    // Bir disk ichida — nusxalanmaydi, bir zumda ko'chadi. Ikkinchi chaqiruvda fayl allaqachon joyida.
    await fs.rename(this.path(id, 'data'), join(process.cwd(), done.url)).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
    });
    return done;
  }

  async cancel(userId: string, id: string): Promise<void> {
    await this.own(userId, id);
    await fs.rm(this.dir(id), { recursive: true, force: true });
  }

  // ─── Ichki ────────────────────────────────────────────────────

  private dir(id: string): string {
    return join(this.root, id);
  }

  private path(id: string, file: string): string {
    return join(this.root, id, file);
  }

  private partCount(size: number): number {
    return Math.ceil(size / PART_SIZE);
  }

  private partBytes(size: number, n: number): number {
    return Math.min(PART_SIZE, size - n * PART_SIZE);
  }

  private remaining(meta: Meta, received: number[]): number {
    return meta.size - received.reduce((sum, n) => sum + this.partBytes(meta.size, n), 0);
  }

  private async state(id: string, meta: Meta): Promise<UploadState> {
    return { id, size: meta.size, partSize: PART_SIZE, received: await this.received(id) };
  }

  private async ids(): Promise<string[]> {
    return (await fs.readdir(this.root)).filter((x) => ID_RE.test(x));
  }

  private async received(id: string): Promise<number[]> {
    const files = await fs.readdir(this.dir(id));
    return files
      .filter((f) => f.endsWith('.ok'))
      .map((f) => Number(f.slice(0, -3)))
      .sort((a, b) => a - b);
  }

  private async readJson<T>(id: string, file: string): Promise<T | null> {
    try {
      return JSON.parse(await fs.readFile(this.path(id, file), 'utf8')) as T;
    } catch {
      return null;
    }
  }

  private readMeta(id: string): Promise<Meta | null> {
    return this.readJson<Meta>(id, 'meta.json');
  }

  private readDone(id: string): Promise<{ url: string } | null> {
    return this.readJson<{ url: string }>(id, 'done.json');
  }

  private async own(userId: string, id: string): Promise<Meta> {
    const meta = ID_RE.test(id) ? await this.readMeta(id) : null;
    if (!meta || meta.userId !== userId) throw new NotFoundException('Yuklash topilmadi');
    return meta;
  }

  private async cleanStale(): Promise<void> {
    try {
      for (const id of await this.ids()) {
        // Papka vaqti har yangi `<n>.ok` bilan yangilanadi
        const { mtimeMs } = await fs.stat(this.dir(id));
        if (Date.now() - mtimeMs > STALE_MS) await fs.rm(this.dir(id), { recursive: true, force: true });
      }
    } catch (e) {
      this.logger.warn(`Chala yuklashlar tozalanmadi: ${(e as Error).message}`);
    }
  }
}
