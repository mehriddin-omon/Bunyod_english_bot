import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { LessonsService, exLevelOf } from './lessons.service';
import { StudentAnswersService, SubmittedAnswer } from './student-answers.service';
import { LessonVideoViewsService } from './lesson-video-views.service';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { LessonAccessGuard } from 'src/common/guard/lesson-access.guard';

/**
 * `@UseGuards(LessonAccessGuard)` — dars kontenti va javob yuborish: mehmonga faqat
 * birinchi 3 ta dars (lesson-gating.service.ts). `GET /lessons` va `GET /lessons/:id`
 * ochiq qoladi — ular `guest_locked` / `guestLocked` belgisini qaytaradi.
 */
@Controller('lessons')
@UseGuards(GuardService, RolesGuard)
export class LessonsController {
  constructor(
    private readonly lessonsService: LessonsService,
    private readonly answersService: StudentAnswersService,
    private readonly videoViews: LessonVideoViewsService,
  ) {}

  /** Eski payload ({itemId}) va yangisini ({questionId}) birdek qabul qiladi */
  private static normalizeAnswers(
    answers: ({ questionId?: string; itemId?: string; answer: string } | null)[] | undefined,
  ): SubmittedAnswer[] {
    return (answers ?? [])
      .map((a) => ({ questionId: a?.questionId ?? a?.itemId ?? '', answer: a?.answer ?? '' }))
      .filter((a) => a.questionId);
  }

  /** GET /lessons?unit_number=1  — React Native ilova uchun */
  @Get()
  async getPublished(@Query('unit_number') unitNumber: string, @Req() req: any) {
    const num = Number(unitNumber);
    if (isNaN(num) || num < 1) return [];
    return this.lessonsService.getPublishedByUnit(num, req.user?.sub);
  }

  /** GET /lessons/units */
  @Get('units')
  async getUnits(@Req() req: any) {
    return this.lessonsService.getUnits(req.user.sub, req.user.role);
  }

  /** GET /lessons/units/:unitId */
  @Get('units/:unitId')
  async getUnit(@Param('unitId') unitId: string, @Req() req: any) {
    return this.lessonsService.getUnit(unitId, req.user.sub, req.user.role);
  }

  /** GET /lessons/units/:unitId/lessons/:lessonId/reading */
  @Get('units/:unitId/lessons/:lessonId/reading')
  @UseGuards(LessonAccessGuard)
  async getReading(
    @Param('lessonId') lessonId: string,
    @Req() req: any,
  ) {
    return this.lessonsService.getReadingContent(lessonId, exLevelOf(req.headers?.['x-ex-level']));
  }

  /** GET /lessons/units/:unitId/lessons/:lessonId/listening */
  @Get('units/:unitId/lessons/:lessonId/listening')
  @UseGuards(LessonAccessGuard)
  async getListening(
    @Param('lessonId') lessonId: string,
    @Req() req: any,
  ) {
    return this.lessonsService.getListeningContent(lessonId, exLevelOf(req.headers?.['x-ex-level']));
  }

  /** GET /lessons/:lessonId/pages */
  @Get(':lessonId/pages')
  @UseGuards(LessonAccessGuard)
  async getLessonPages(@Param('lessonId') lessonId: string) {
    return this.lessonsService.getLessonPages(lessonId);
  }

  /** GET /lessons/:lessonId/content */
  @Get(':lessonId/content')
  @UseGuards(LessonAccessGuard)
  async getLessonContent(@Param('lessonId') lessonId: string) {
    return this.lessonsService.getLessonContent(lessonId);
  }

  /** GET /lessons/:lessonId/videos — dars video materiallari */
  @Get(':lessonId/videos')
  @UseGuards(LessonAccessGuard)
  async getLessonVideos(@Param('lessonId') lessonId: string) {
    return this.lessonsService.getLessonVideos(lessonId);
  }

  /** GET /lessons/:lessonId/videos/views — o'quvchining shu darsdagi videolarni ko'rgan foizi */
  @Get(':lessonId/videos/views')
  @UseGuards(LessonAccessGuard)
  async getVideoViews(@Param('lessonId') lessonId: string, @Req() req: any) {
    return this.videoViews.forLesson(req.user.sub, lessonId);
  }

  /**
   * POST /lessons/:lessonId/videos/:videoId/progress { watchedSec, durationSec } — haqiqatda ko'rilgan soniyalar
   * (ilova sanaydi, oldinga sakrash kirmaydi). 85% dan keyin «ko'rildi». Qiymat faqat o'sadi.
   */
  @Post(':lessonId/videos/:videoId/progress')
  @UseGuards(LessonAccessGuard)
  async saveVideoProgress(
    @Param('lessonId') lessonId: string,
    @Param('videoId', ParseUUIDPipe) videoId: string,
    @Body() body: { watchedSec?: number; durationSec?: number },
    @Req() req: any,
  ) {
    return this.videoViews.saveProgress(req.user.sub, lessonId, videoId, body?.watchedSec, body?.durationSec);
  }

  /** GET /lessons/:lessonId/blocks */
  @Get(':lessonId/blocks')
  @UseGuards(LessonAccessGuard)
  async getLessonBlocks(@Param('lessonId') lessonId: string, @Req() req: any) {
    // X-Ex-Level: ilova qaysi mashq imkoniyatlarini ko'rsata oladi (eski ilova yubormaydi → 1)
    return this.lessonsService.getLessonBlocks(lessonId, exLevelOf(req.headers?.['x-ex-level']));
  }

  /**
   * GET /lessons/:lessonId/my-answers — o'quvchining qolip mashqlaridagi saqlangan javoblari,
   * urinishlar soni va coini (ilova mashqni ochganda natijani tiklaydi)
   */
  @Get(':lessonId/my-answers')
  @UseGuards(LessonAccessGuard)
  async getMyAnswers(@Param('lessonId') lessonId: string, @Req() req: any) {
    return this.answersService.getMyAnswers(lessonId, req.user.sub);
  }

  /**
   * POST /lessons/:lessonId/blocks/:blockId/submit — UNIVERSAL submit
   * (quiz | reading | listening | grammar — server blok turini o'zi aniqlaydi)
   */
  @Post(':lessonId/blocks/:blockId/submit')
  @UseGuards(LessonAccessGuard)
  async submitBlock(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Body()
    body: {
      answers?: { questionId?: string; itemId?: string; answer: string }[];
      /** urinish sanalmaydigan mashqlar (runner yakunida qayta yuborilgan) */
      skipAttemptFor?: string[];
    },
    @Req() req: any,
  ) {
    return this.answersService.submitBlock(
      lessonId,
      blockId,
      req.user.sub,
      LessonsController.normalizeAnswers(body?.answers),
      Array.isArray(body?.skipAttemptFor) ? body.skipAttemptFor.filter((x) => typeof x === 'string') : [],
    );
  }

  /** POST /lessons/:lessonId/quiz/:quizId/submit — quiz javoblarini topshirish (eski, saqlanadi) */
  @Post(':lessonId/quiz/:quizId/submit')
  @UseGuards(LessonAccessGuard)
  async submitQuiz(
    @Param('lessonId') lessonId: string,
    @Param('quizId') quizId: string,
    @Body() body: { answers?: { questionId?: string; itemId?: string; answer: string }[] },
    @Req() req: any,
  ) {
    return this.answersService.submitQuiz(
      lessonId,
      quizId,
      req.user.sub,
      LessonsController.normalizeAnswers(body?.answers),
    );
  }

  /** POST /lessons/:lessonId/reading/:blockId/submit — reading javoblari */
  @Post(':lessonId/reading/:blockId/submit')
  @UseGuards(LessonAccessGuard)
  async submitReading(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Body() body: { answers?: { questionId?: string; itemId?: string; answer: string }[] },
    @Req() req: any,
  ) {
    return this.answersService.submitReading(
      lessonId,
      blockId,
      req.user.sub,
      LessonsController.normalizeAnswers(body?.answers),
    );
  }

  /** POST /lessons/:lessonId/listening/:blockId/submit — listening javoblari */
  @Post(':lessonId/listening/:blockId/submit')
  @UseGuards(LessonAccessGuard)
  async submitListening(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Body() body: { answers?: { questionId?: string; itemId?: string; answer: string }[] },
    @Req() req: any,
  ) {
    return this.answersService.submitListening(
      lessonId,
      blockId,
      req.user.sub,
      LessonsController.normalizeAnswers(body?.answers),
    );
  }

  /** GET /lessons/:lessonId */
  @Get(':lessonId')
  async getLesson(@Param('lessonId') lessonId: string, @Req() req: any) {
    return this.lessonsService.getLesson(lessonId, req.user.sub);
  }
}
