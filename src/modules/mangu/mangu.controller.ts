import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { ManguService } from './mangu.service';
import { ManguGameService } from './mangu-game.service';
import { AcceptByCodeDto, CreateManguMatchDto } from './dto/create-match.dto';
import { SubmitAnswerDto } from './dto/submit-answer.dto';

/**
 * MANGU — bellashuv (tayyorgarlik qismi).
 * O'yinning o'zi (savol-javob, ball, winner) keyingi iteratsiya.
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

  /** Menga yuborilgan, hali qabul qilinmagan chaqiriqlar */
  @Get('invites')
  invites(@Req() req: any) {
    return this.svc.getInvites(req.user.sub);
  }

  /** Match yaratish */
  @Post('matches')
  create(@Req() req: any, @Body() dto: CreateManguMatchDto) {
    return this.svc.createMatch(req.user.sub, dto);
  }

  /** Match holati (polling) */
  @Get('matches/:id')
  status(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getMatch(req.user.sub, id);
  }

  /** Guruhdosh chaqiriqni qabul qiladi */
  @Post('matches/:id/accept')
  accept(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.acceptInvite(req.user.sub, id);
  }

  /** Taklif link orqali kirish */
  @Post('matches/by-code')
  acceptByCode(@Req() req: any, @Body() body: AcceptByCodeDto) {
    return this.svc.acceptByCode(req.user.sub, body.code);
  }

  /** Raqib so'rovni rad etadi */
  @Post('matches/:id/decline')
  decline(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.declineInvite(req.user.sub, id);
  }

  /** Bekor qilish */
  @Post('matches/:id/cancel')
  cancel(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancelMatch(req.user.sub, id);
  }

  // ─── O'yin oqimi ────────────────────────────────────────────────────────

  /** O'yinni boshlash — savollar birinchi chaqiruvda atomik yoziladi */
  @Post('matches/:id/start')
  start(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.game.startMatch(req.user.sub, id);
  }

  /** O'yin holati (polling) — joriy savol, raqibning indeksi, ballar */
  @Get('matches/:id/state')
  state(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.game.getState(req.user.sub, id);
  }

  /** Javob yuborish */
  @Post('matches/:id/answer')
  answer(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: SubmitAnswerDto) {
    return this.game.submitAnswer(req.user.sub, id, body);
  }
}
