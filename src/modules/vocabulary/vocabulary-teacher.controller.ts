import { Controller, Post, Get, Patch, Put, Delete, Body, Param, Query, UseGuards } from '@nestjs/common';
import { VocabularyService } from './vocabulary.service';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { CreateWordDto, UpdateWordDto, CreatePairDto, UpsertExamplesDto, ReplaceLessonVocabularyDto } from './dto';

@Controller('vocabulary')
@UseGuards(GuardService, RolesGuard)
@Roles(Role.teacher, Role.admin)
export class VocabularyTeacherController {
  constructor(
    private readonly vocabularyService: VocabularyService
  ) {}

  // ─── Words ─────────────────────────────────────────────────────────────────

  @Post('words')
  createWord(@Body() body: CreateWordDto) {
    return this.vocabularyService.createWord(body);
  }

  @Patch('words/:wordId')
  updateWord(@Param('wordId') wordId: string, @Body() body: UpdateWordDto) {
    return this.vocabularyService.updateWord(wordId, body);
  }

  // ─── Pairs ─────────────────────────────────────────────────────────────────

  @Post('pairs')
  createPair(@Body() body: CreatePairDto) {
    return this.vocabularyService.createPair(body);
  }

  @Put('pairs/:pairId/examples')
  upsertExamples(@Param('pairId') pairId: string, @Body() body: UpsertExamplesDto) {
    return this.vocabularyService.upsertExamples(pairId, body.examples ?? []);
  }

  @Delete('pairs/:pairId')
  deletePair(@Param('pairId') pairId: string) {
    return this.vocabularyService.deletePair(pairId);
  }

  // ─── Lesson pairs ──────────────────────────────────────────────────────────

  @Get('lesson/:lessonId/pairs')
  getPairsForLesson(@Param('lessonId') lessonId: string) {
    return this.vocabularyService.getPairsForLesson(lessonId);
  }

  /**
   * POST /vocabulary/lesson/:lessonId/replace — darsning lug'atini YANGI to'plam bilan almashtirish.
   * Eski so'zlar o'chmaydi; lug'atda faolligi bor o'quvchilar eski to'plamda qoladi.
   */
  @Post('lesson/:lessonId/replace')
  replaceLessonVocabulary(@Param('lessonId') lessonId: string, @Body() body: ReplaceLessonVocabularyDto) {
    return this.vocabularyService.replaceLessonVocabulary(lessonId, body.words);
  }

  // ─── Student analytics ─────────────────────────────────────────────────────

  @Get('teacher/student/:studentId/analytics')
  getStudentAnalytics(
    @Param('studentId') studentId: string,
    @Query('lessonId') lessonId?: string,
  ) {
    return this.vocabularyService.getStudentAnalytics(studentId, lessonId);
  }

  // ─── Talaffuz (ElevenLabs) — yo'q yoki eski Google ovozlarini to'ldirish ────

  @Post('admin/regenerate-tts')
  @Roles(Role.teacher, Role.admin)
  regenerateMissingTts(@Query('lessonId') lessonId?: string) {
    return this.vocabularyService.regenerateMissingTts(lessonId || undefined);
  }
}
