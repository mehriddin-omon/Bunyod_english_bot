import { Logger, LogLevel, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { config, corsConfig } from './config';
import helmet from 'helmet';
import { runWithRequestMemo } from './common/services/request-memo';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { networkInterfaces } from 'os';
import { ensureQuizEnum } from './database/ensure-quiz-enum';
import { ensureStudentAnswersMigrated } from './database/ensure-student-answers';
import { ensureExercisesUnified } from './database/ensure-exercises-unified';
import { ensureVocabSets } from './database/ensure-vocab-sets';
import { ensureVocabMeaning } from './database/ensure-vocab-meaning';
import { ensureVocabFsrs } from './database/ensure-vocab-fsrs';
import { ensureHelpArticles } from './database/ensure-help-articles';
import { ensureExerciseTemplates } from './database/ensure-exercise-templates';
// import { UUIDInterceptor } from 'src/infrastructure';

export default class Application {
  private static readonly logger = new Logger(Application.name);

  public static async main(): Promise<void> {
    const uploadsDir = join(process.cwd(), 'uploads');
    for (const sub of ['audio', 'images', 'videos', 'documents', 'speaking', 'tts']) {
      const dir = join(uploadsDir, sub);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    }

    // TypeORM synchronize'dan oldin exercise_type ustunini enum ga o'tkazamiz
    await ensureQuizEnum();
    // quiz_exercises/quiz_items -> exercises/exercise_items + reading/listening
    // savollarini yagona tizimga ko'chirish (synchronize'dan OLDIN)
    await ensureExercisesUnified();
    // «Test qoliblari»: yangi mashq turlari (enum) + settings/meta ustunlari
    await ensureExerciseTemplates();

    // rawBody — Zoom webhook imzosini tekshirish uchun (src/modules/online-lessons)
    const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

    // synchronize student_answers ni yaratganidan keyin eski javoblarni ko'chiramiz
    await ensureStudentAnswersMigrated();
    // lug'at to'plamlari: vocab_visible() funksiyasi va mixlash jadvali
    await ensureVocabSets();
    // bir ma'no = bitta natija: vocab_meaning_key() va triggerlar (1792800000000)
    await ensureVocabMeaning();
    // lug'at xotirasi (FSRS): SQL funksiyalari + bir martalik tiklash (1794100000000)
    await ensureVocabFsrs();
    // «Qanday ishlaydi» qo'llanmasi: birinchi maqolalar (jadval bo'sh bo'lsa)
    await ensureHelpArticles();

    app.useStaticAssets(uploadsDir, { prefix: '/uploads' });
    const environment = config.NODE_ENV || 'development';
    app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
    // GET so'rov ichida takror hisoblarni bir marta bajarish (request-memo.ts)
    app.use((req: { method: string }, _res: unknown, next: () => void) =>
      req.method === 'GET' ? runWithRequestMemo(next) : next(),
    );
    app.enableCors(corsConfig[environment]);
    app.useGlobalFilters(new GlobalExceptionFilter());

    const apiPrefix = 'api/v1';
    app.setGlobalPrefix(apiPrefix);

    const port = config.APP_PORT || 2003;
    const logLevels: LogLevel[] =
      environment === 'production'
        ? ['error']
        : ['error', 'warn', 'log', 'debug', 'verbose'];

    app.useLogger(logLevels);
    // app.useGlobalInterceptors(new UUIDInterceptor()); //:id ning UUID bo'lishiga javobgar funktsiya
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
        validationError: { target: false, value: false },
      }),
    );
    // Node standarti — 5 daqiqa: sekin internetda fayl yuklash yarim yo'lda 408 bilan uzilardi (2026-12-23).
    // Sarlavhalar uchun alohida chegara (headersTimeout, 60 s) o'z joyida qoladi.
    app.getHttpServer().requestTimeout = 60 * 60 * 1000;
    // '0.0.0.0' — barcha tarmoq interfeyslarini tinglaydi, ya'ni backendga
    // faqat localhost emas, LAN IP (masalan http://10.182.47.196:2003) orqali
    // ham ulanish mumkin. Haqiqiy telefonda Expo Go bilan test qilish uchun kerak.
    await app
      .listen(port, '0.0.0.0', () => {
        Application.logger.log(
          `Application is running on: http://localhost:${port}/${apiPrefix}`,
        );
        for (const iface of Object.values(networkInterfaces())) {
          for (const info of iface ?? []) {
            if (info.family === 'IPv4' && !info.internal) {
              Application.logger.log(
                `LAN (telefon uchun):       http://${info.address}:${port}/${apiPrefix}`,
              );
            }
          }
        }
      })
      .catch((error) => {
        Application.logger.error(
          `Failed to start the application: ${(error as Error).message}`,
          (error as Error).stack,
        );
        process.exit(1); // Exit the process if the application fails to start
      });
  }
}
