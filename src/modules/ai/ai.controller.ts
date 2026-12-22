import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Public } from 'src/common/decorators/jwt-public.decorator';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { AI_MAX_AUDIO_BYTES } from './ai.constants';
import { AiAdminService } from './ai-admin.service';
import { AI_CARD_MAX_BYTES, AiCardsService } from './ai-cards.service';
import { AiService } from './ai.service';
import { AiSettingsDto, AiTurnDto, EndAiSessionDto, StartAiSessionDto } from './dto/ai.dto';

/**
 * PROFESSOR DINO — o'quvchi (ilova) endpointlari (2026-12-21). `AI_ENABLED=false` bo'lsa suhbat endpointlari 503.
 *   GET  /ai/config              — @Public: { enabled } (ilova AI tabini shunga qarab ko'rsatadi)
 *   GET  /ai/moods               — kayfiyatlar, rolli ssenariylar, darajalar, daqiqalar
 *   GET  /ai/topics              — joriy dars + boshqa ochiq darslar + erkin
 *   GET  /ai/settings | PUT      — sozlamalar (PUT `consent: true` — rozilik)
 *   POST /ai/sessions            — boshlash → Dino salomi (matn + ovoz)
 *   POST /ai/chat/turn           — multipart `audio` (m4a, ≤ 60 s / 5 MB) + `sessionId`
 *   POST /ai/sessions/:id/end    — yakunlash: baho, xulosa (coin yo'q)
 *   GET  /ai/sessions?page=      — tarix
 *   GET  /ai/sessions/:id        — natija + transkript
 *   GET  /ai/stats/week          — haftalik statistika
 */
@Controller('ai')
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Public()
  @Get('config')
  config() {
    return this.ai.publicConfig();
  }

  @Get('moods')
  moods() {
    return this.ai.moods();
  }

  @Get('topics')
  topics(@Req() req: any) {
    return this.ai.topics(req.user);
  }

  @Get('settings')
  getSettings(@Req() req: any) {
    return this.ai.getSettings(req.user);
  }

  @Put('settings')
  updateSettings(@Req() req: any, @Body() dto: AiSettingsDto) {
    return this.ai.updateSettings(req.user, dto);
  }

  @Post('sessions')
  start(@Req() req: any, @Body() dto: StartAiSessionDto) {
    return this.ai.start(req.user, dto);
  }

  @Post('chat/turn')
  @UseInterceptors(FileInterceptor('audio', { storage: memoryStorage(), limits: { fileSize: AI_MAX_AUDIO_BYTES } }))
  turn(@Req() req: any, @Body() dto: AiTurnDto, @UploadedFile() file: Express.Multer.File) {
    return this.ai.turn(req.user, dto.sessionId, file);
  }

  @Post('sessions/:id/end')
  end(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EndAiSessionDto) {
    return this.ai.end(req.user, id, dto?.reason ?? 'student');
  }

  @Get('sessions')
  history(@Req() req: any, @Query('page') page?: string) {
    return this.ai.history(req.user, page);
  }

  @Get('sessions/:id')
  detail(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.ai.detail(req.user, id);
  }

  @Get('stats/week')
  week(@Req() req: any) {
    return this.ai.weekStats(req.user);
  }
}

/** Teacher paneli — o'quvchilarning AI suhbatlari (faqat o'qish). `teacher/ai` yo'li ovozlar sahifasida band. */
@Controller('teacher/ai-chats')
@Roles(Role.teacher, Role.subTeacher, Role.admin, Role.superAdmin)
export class TeacherAiChatsController {
  constructor(private readonly admin: AiAdminService) {}

  @Get()
  list(
    @Req() req: any,
    @Query('studentId') studentId?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
  ) {
    return this.admin.list(req.user, { studentId, search, page });
  }

  @Get(':id')
  detail(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.detail(req.user, id);
  }
}

/** Admin — AI statistikasi (limitni tanlash uchun) */
@Controller('admin/ai')
@Roles(Role.admin, Role.superAdmin)
export class AdminAiController {
  constructor(private readonly admin: AiAdminService) {}

  @Get('stats')
  stats(@Query('days') days?: string) {
    return this.admin.stats(days);
  }
}

/** Dars metodika kartasi — teacher dars muharriri «AI (Dino)» tabi (2026-12-22) */
@Controller('teacher/lessons/:lessonId/ai-card')
@Roles(Role.teacher, Role.admin, Role.superAdmin)
export class TeacherAiCardController {
  constructor(private readonly cards: AiCardsService) {}

  @Get()
  get(@Param('lessonId', ParseUUIDPipe) lessonId: string) {
    return this.cards.get(lessonId);
  }

  @Post('generate')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: AI_CARD_MAX_BYTES } }))
  generate(@Param('lessonId', ParseUUIDPipe) lessonId: string, @UploadedFile() file: Express.Multer.File) {
    return this.cards.generate(lessonId, file);
  }

  @Put()
  save(@Param('lessonId', ParseUUIDPipe) lessonId: string, @Body() body: Record<string, unknown>, @Req() req: any) {
    return this.cards.save(lessonId, body, req.user?.sub ?? null);
  }

  @Delete()
  remove(@Param('lessonId', ParseUUIDPipe) lessonId: string) {
    return this.cards.remove(lessonId);
  }
}
