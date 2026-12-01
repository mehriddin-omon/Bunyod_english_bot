import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { CreateTtsVoiceDto, PreviewTtsVoiceDto, SetSectionVoiceDto, UpdateTtsVoiceDto } from './dto/tts-voice.dto';
import { TtsVoicesService } from './tts-voices.service';
import { TtsService } from './tts.service';

const PREVIEW_TEXT = 'Hello! This is how I sound. Let us learn English together.';

/**
 * AI OVOZLAR (teacher «AI» sahifasi) — faqat teacher va admin.
 *   GET    /teacher/ai/voices              — ro'yxat (+ qaysi bo'limda tanlangan), limit
 *   POST   /teacher/ai/voices              — qo'shish (≤ 30)
 *   PUT    /teacher/ai/voices/:id          — tahrirlash
 *   DELETE /teacher/ai/voices/:id          — o'chirish (tanlangan bo'lim ovozi — 400)
 *   POST   /teacher/ai/voices/:id/preview  — namuna: ElevenLabs preview fayli yoki keshlangan qisqa gap
 *   GET    /teacher/ai/sections            — bo'lim ovozlari
 *   PUT    /teacher/ai/sections/:section   — bo'lim ovozini tanlash {voiceRef}
 */
@Controller('teacher/ai')
@UseGuards(GuardService, RolesGuard)
@Roles(Role.teacher, Role.admin, Role.superAdmin)
export class TtsVoicesController {
  constructor(
    private readonly voices: TtsVoicesService,
    private readonly tts: TtsService,
  ) {}

  @Get('voices')
  list() {
    return this.voices.list();
  }

  @Post('voices')
  create(@Body() dto: CreateTtsVoiceDto) {
    return this.voices.create(dto);
  }

  @Put('voices/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTtsVoiceDto) {
    return this.voices.update(id, dto);
  }

  @Delete('voices/:id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.voices.remove(id);
  }

  @Post('voices/:id/preview')
  async preview(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PreviewTtsVoiceDto) {
    const voice = await this.voices.get(id);
    const custom = TtsService.normalize(dto?.text);
    if (!custom) {
      const url = await this.voices.previewUrlOf(voice);
      if (url) return { url, source: 'elevenlabs' as const };
    }
    if (!this.tts.enabled) return { url: null, source: 'disabled' as const };
    const row = await this.tts.ensure(custom || PREVIEW_TEXT, req.user.sub, voice.voiceId);
    return row ? { url: row.url, source: 'generated' as const } : { url: null, source: 'error' as const };
  }

  @Get('sections')
  sections() {
    return this.voices.getSections();
  }

  @Put('sections/:section')
  setSection(@Param('section') section: string, @Body() dto: SetSectionVoiceDto) {
    return this.voices.setSection(section, dto.voiceRef);
  }
}
