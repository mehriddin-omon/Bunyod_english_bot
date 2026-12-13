import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { ManguService } from './mangu.service';
import { ManguGameService } from './mangu-game.service';
import { AcceptByCodeDto, CreateManguMatchDto } from './dto/create-match.dto';
import { SubmitAnswerDto } from './dto/submit-answer.dto';

/** `?lite=1` — savollar ro'yxatisiz (ilovada bor; yuklama kamayadi) */
const isLite = (v?: string) => v === '1' || v === 'true';

/**
 * MANGU — bellashuv (1×1 va guruh, 2026-12-12).
 * Jonli yangilanish socket orqali (`mangu:update`, `/chat` namespace); bu yerdagi GET'lar — zaxira.
 */
@Controller('mangu')
@UseGuards(GuardService, RolesGuard)
@Roles(Role.student)
export class ManguController {
  constructor(
    private readonly svc: ManguService,
    private readonly game: ManguGameService,
  ) {}

  /** O'quvchiga ko'rinadigan mavzular (ochiq va lug'ati bor darslar) */
  @Get('vocab-sources')
  vocabSources(@Req() req: any) {
    return this.svc.getVocabSources(req.user.sub);
  }

  /** Guruhdoshlar — bellashsa bo'ladigan ro'yxat */
  @Get('groupmates')
  groupmates(@Req() req: any) {
    return this.svc.getGroupmates(req.user.sub);
  }

  /** Tarix (Profil → MANGU → «Tarix»): tugagan bellashuvlarim, eng yangisi birinchi */
  @Get('history')
  history(@Req() req: any) {
    return this.svc.getHistory(req.user.sub);
  }

  /** Menga yuborilgan, hali javob berilmagan chaqiriqlar */
  @Get('invites')
  invites(@Req() req: any) {
    return this.svc.getInvites(req.user.sub);
  }

  /** Bellashuv yaratish — bitta, bir nechta yoki butun guruhga chaqiruv */
  @Post('matches')
  create(@Req() req: any, @Body() dto: CreateManguMatchDto) {
    return this.svc.createMatch(req.user.sub, dto);
  }

  /** Kutish xonasi holati (ishtirokchilar bilan) */
  @Get('matches/:id')
  status(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getMatch(req.user.sub, id);
  }

  /** Chaqiriqni qabul qilish */
  @Post('matches/:id/accept')
  accept(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.acceptInvite(req.user.sub, id);
  }

  /** Taklif link orqali kirish (eski) */
  @Post('matches/by-code')
  acceptByCode(@Req() req: any, @Body() body: AcceptByCodeDto) {
    return this.svc.acceptByCode(req.user.sub, body.code);
  }

  /** Chaqiriqni rad etish */
  @Post('matches/:id/decline')
  decline(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.declineInvite(req.user.sub, id);
  }

  /** Chaqiruvchi — «Hozir boshlash» (30 s kutmasdan) */
  @Post('matches/:id/begin')
  begin(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.beginNow(req.user.sub, id);
  }

  /** Bekor qilish / chiqish */
  @Post('matches/:id/cancel')
  cancel(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancelMatch(req.user.sub, id);
  }

  // ─── O'yin oqimi ────────────────────────────────────────────────────────

  /** O'yin holati savollar bilan (o'yin ekrani ochilganda bir marta) */
  @Post('matches/:id/start')
  start(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.game.startMatch(req.user.sub, id);
  }

  /** O'yin holati (zaxira so'rov) — joriy savol, poyga chizig'i, ballar */
  @Get('matches/:id/state')
  state(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Query('lite') lite?: string) {
    return this.game.getState(req.user.sub, id, isLite(lite));
  }

  /** Javob yuborish */
  @Post('matches/:id/answer')
  answer(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SubmitAnswerDto,
    @Query('lite') lite?: string,
  ) {
    return this.game.submitAnswer(req.user.sub, id, body, isLite(lite));
  }
}
