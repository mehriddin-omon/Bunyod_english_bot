import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards, HttpCode, HttpStatus, Req } from '@nestjs/common';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { BlocksService, SaveExerciseFullDto, SaveSpeakingTaskDto, SaveVideoDto, SaveWritingTaskDto } from './blocks.service';

@Controller('teacher/lessons/:lessonId')
@UseGuards(GuardService, RolesGuard)
@Roles(Role.teacher, Role.admin)
export class BlocksController {
  constructor(private readonly svc: BlocksService) {}

  // ─── Block CRUD ───────────────────────────────────────────────

  @Get('blocks')
  getBlocks(@Param('lessonId') lessonId: string) {
    return this.svc.getBlocks(lessonId);
  }

  @Post('blocks')
  @HttpCode(HttpStatus.CREATED)
  addBlock(
    @Param('lessonId') lessonId: string,
    @Body() dto: { type: string; grammarPage?: string; title?: string; textContent?: string; fileId?: string; kind?: string },
  ) {
    return this.svc.addBlock(lessonId, dto);
  }

  @Delete('blocks/:blockId')
  deleteBlock(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string) {
    return this.svc.deleteBlock(lessonId, blockId);
  }

  @Put('blocks/reorder')
  reorderBlocks(@Param('lessonId') lessonId: string, @Body('blockIds') blockIds: string[]) {
    return this.svc.reorderBlocks(lessonId, blockIds);
  }

  // ─── Grammar ──────────────────────────────────────────────────

  @Put('blocks/:blockId/grammar-page')
  updateGrammarPage(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Body('grammarPage') pageName: string,
  ) {
    return this.svc.updateGrammarPage(lessonId, blockId, pageName);
  }

  /** Grammatika bo'limidagi video / qoida kartalari / mashqlarning aralash tartibi */
  @Put('blocks/:blockId/grammar-layout')
  updateGrammarLayout(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Body('layout') layout: string[],
  ) {
    return this.svc.updateGrammarLayout(lessonId, blockId, layout);
  }

  // ─── Reading ──────────────────────────────────────────────────

  @Get('blocks/:blockId/reading')
  getReading(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string) {
    return this.svc.getReading(lessonId, blockId);
  }

  @Put('blocks/:blockId/reading')
  saveReading(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string, @Body() dto: any) {
    return this.svc.saveReading(lessonId, blockId, dto);
  }

  /** «Audioni yaratish»: darsdagi barcha reading matnlari «Reading ovozi»da (gapma-gap, 4 ta parallel) */
  @Post('reading-audio')
  generateReadingAudio(@Param('lessonId') lessonId: string, @Req() req: any) {
    return this.svc.generateReadingAudio(lessonId, req.user?.sub ?? null);
  }

  // ─── Listening ────────────────────────────────────────────────

  @Get('blocks/:blockId/listening')
  getListening(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string) {
    return this.svc.getListening(lessonId, blockId);
  }

  @Put('blocks/:blockId/listening')
  saveListening(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string, @Body() dto: any) {
    return this.svc.saveListening(lessonId, blockId, dto);
  }

  // ─── Speaking topshirig'i ───────────────────────────────────

  @Get('blocks/:blockId/speaking')
  getSpeakingTask(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string) {
    return this.svc.getSpeakingTask(lessonId, blockId);
  }

  @Put('blocks/:blockId/speaking')
  saveSpeakingTask(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string, @Body() dto: SaveSpeakingTaskDto) {
    return this.svc.saveSpeakingTask(lessonId, blockId, dto);
  }

  // ─── Writing topshirig'i ────────────────────────────────────

  @Get('blocks/:blockId/writing')
  getWritingTask(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string) {
    return this.svc.getWritingTask(lessonId, blockId);
  }

  @Put('blocks/:blockId/writing')
  saveWritingTask(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string, @Body() dto: SaveWritingTaskDto) {
    return this.svc.saveWritingTask(lessonId, blockId, dto);
  }

  // ─── Video ──────────────────────────────────────────────────

  /** Video muharriri: Grammatika mashqlari ro'yxati (tushuntirish videosini bog'lash uchun) */
  @Get('video-targets')
  getVideoTargets(@Param('lessonId') lessonId: string) {
    return this.svc.getVideoTargets(lessonId);
  }

  @Get('blocks/:blockId/video')
  getVideo(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string) {
    return this.svc.getVideo(lessonId, blockId);
  }

  @Put('blocks/:blockId/video')
  saveVideo(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string, @Body() dto: SaveVideoDto) {
    return this.svc.saveVideo(lessonId, blockId, dto);
  }

  // ─── Quiz ─────────────────────────────────────────────────────

  @Get('blocks/:blockId/quiz')
  getQuiz(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string) {
    return this.svc.getQuiz(lessonId, blockId);
  }

  @Put('blocks/:blockId/quiz')
  saveQuiz(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string, @Body() dto: { title?: string; instructions?: string | null }) {
    return this.svc.saveQuiz(lessonId, blockId, dto);
  }

  // ─── Mashqlar (Exercises) — UMUMIY CRUD, istalgan blok turi uchun ─────
  // (quiz | reading | listening | grammar — blok turi serverda avtomatik aniqlanadi)

  @Get('blocks/:blockId/exercises')
  getExercises(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string) {
    return this.svc.getExercises(lessonId, blockId);
  }

  @Post('blocks/:blockId/exercises')
  @HttpCode(HttpStatus.CREATED)
  addExerciseGeneric(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Body() dto: { title?: string; instructions?: string; exerciseType: string; settings?: Record<string, any> | null; status?: 'draft' | 'published' },
  ) {
    return this.svc.addExercise(lessonId, blockId, dto);
  }

  @Put('blocks/:blockId/exercises/reorder')
  reorderExercisesGeneric(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Body('exerciseIds') exerciseIds: string[],
  ) {
    return this.svc.reorderExercises(lessonId, blockId, exerciseIds);
  }

  @Put('blocks/:blockId/exercises/:exerciseId')
  updateExerciseGeneric(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Param('exerciseId') exerciseId: string,
    @Body() dto: { title?: string; instructions?: string; exerciseType?: string; settings?: Record<string, any> | null },
  ) {
    return this.svc.updateExercise(lessonId, blockId, exerciseId, dto);
  }

  /** Qolip muharriri: mashq + barcha elementlarini bitta so'rovda saqlash */
  @Put('blocks/:blockId/exercises/:exerciseId/full')
  saveExerciseFull(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Param('exerciseId') exerciseId: string,
    @Body() dto: SaveExerciseFullDto,
  ) {
    return this.svc.saveExerciseFull(lessonId, blockId, exerciseId, dto);
  }

  /** «Qayta ovozlashtirish»: shu Reading mashqi matni joriy «Reading ovozi»da qayta yaratiladi */
  @Post('blocks/:blockId/exercises/:exerciseId/voice')
  revoiceExercise(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Param('exerciseId') exerciseId: string,
    @Req() req: any,
    @Body('enable') enable?: boolean,
  ) {
    return this.svc.revoiceExercise(lessonId, blockId, exerciseId, req.user?.sub ?? null, enable === true);
  }

  @Delete('blocks/:blockId/exercises/:exerciseId')
  deleteExerciseGeneric(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Param('exerciseId') exerciseId: string,
  ) {
    return this.svc.deleteExercise(lessonId, blockId, exerciseId);
  }

  @Post('blocks/:blockId/exercises/:exerciseId/items')
  @HttpCode(HttpStatus.CREATED)
  addItemGeneric(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Param('exerciseId') exerciseId: string,
    @Body() dto: { itemText: string; correctAnswer: string; options?: any[]; imageUrl?: string; explanation?: string },
  ) {
    return this.svc.addItem(lessonId, blockId, exerciseId, dto);
  }

  @Put('blocks/:blockId/exercises/:exerciseId/items/reorder')
  reorderItemsGeneric(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Param('exerciseId') exerciseId: string,
    @Body('itemIds') itemIds: string[],
  ) {
    return this.svc.reorderItems(lessonId, blockId, exerciseId, itemIds);
  }

  @Put('blocks/:blockId/exercises/:exerciseId/items/:itemId')
  updateItemGeneric(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Param('exerciseId') exerciseId: string,
    @Param('itemId') itemId: string,
    @Body() dto: { itemText?: string; correctAnswer?: string; options?: any[] | null; imageUrl?: string | null; explanation?: string | null },
  ) {
    return this.svc.updateItem(lessonId, blockId, exerciseId, itemId, dto);
  }

  @Delete('blocks/:blockId/exercises/:exerciseId/items/:itemId')
  deleteItemGeneric(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Param('exerciseId') exerciseId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.svc.deleteItem(lessonId, blockId, exerciseId, itemId);
  }
}
