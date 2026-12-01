import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { TtsService } from './tts.service';
import { TtsVoicesService } from './tts-voices.service';

/**
 * TALAFFUZ (ElevenLabs).
 *   GET  /tts?text=...[&section=vocabulary] — hamma kirgan foydalanuvchi; `{ url, words, status }`
 *        (`section` berilsa — o'sha bo'lim ovozi, aks holda `ELEVENLABS_VOICE_ID`)
 *   POST /teacher/tts/batch {texts} — teacher oldindan ovozlashtiradi (ko'pi bilan 200 ta matn)
 * GET bo'lgani uchun ilovada `api_cache` ga tushadi — internetsiz ham manzil topiladi.
 */
@Controller()
@UseGuards(GuardService, RolesGuard)
export class TtsController {
  constructor(private readonly tts: TtsService) {}

  @Get('tts')
  @Roles(Role.student, Role.subTeacher, Role.teacher, Role.admin, Role.superAdmin)
  lookup(@Req() req: any, @Query('text') text: string, @Query('section') section?: string, @Query('peek') peek?: string) {
    return this.tts.lookup(req.user, text ?? '', TtsVoicesService.isSection(section) ? section : null, peek === '1' || peek === 'true');
  }

  @Post('teacher/tts/batch')
  @Roles(Role.subTeacher, Role.teacher, Role.admin, Role.superAdmin)
  batch(@Req() req: any, @Body() body: { texts?: unknown; section?: unknown }) {
    const texts = Array.isArray(body?.texts) ? body.texts.filter((t): t is string => typeof t === 'string').slice(0, 200) : [];
    // `section` (ixtiyoriy) — bo'lim ovozi (masalan ilova ichidagi readinglar: 'reading')
    const section = TtsVoicesService.isSection(body?.section) ? body.section : null;
    return section ? this.tts.voiceMany(texts, section, req.user.sub) : this.tts.ensureMany(texts, req.user.sub);
  }
}
