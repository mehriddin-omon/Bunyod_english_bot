import { Body, Controller, Delete, Get, Param, Put, Req, UseGuards } from '@nestjs/common';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { ExerciseDocumentsService } from './exercise-documents.service';

/** Universal muharrir hujjatlari va mashq holati (qoralama / nashr) — 2026-12-19 */
@Controller('teacher/lessons/:lessonId/blocks/:blockId')
@UseGuards(GuardService, RolesGuard)
@Roles(Role.teacher, Role.admin)
export class ExerciseDocumentsController {
  constructor(private readonly svc: ExerciseDocumentsService) {}

  @Get('documents')
  list(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string) {
    return this.svc.list(lessonId, blockId);
  }

  @Get('documents/:screen')
  get(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string, @Param('screen') screen: string) {
    return this.svc.get(lessonId, blockId, screen);
  }

  @Put('documents/:screen')
  save(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Param('screen') screen: string,
    @Body() body: { doc: unknown; title?: string | null; synced?: boolean; status?: unknown },
    @Req() req: any,
  ) {
    return this.svc.save(lessonId, blockId, screen, body, req.user?.sub ?? null);
  }

  @Delete('documents/:screen')
  remove(@Param('lessonId') lessonId: string, @Param('blockId') blockId: string, @Param('screen') screen: string) {
    return this.svc.remove(lessonId, blockId, screen);
  }

  /** Dars ro'yxati tartibi: { exerciseIds, layout? (Grammar), documents: [{ screen, position }] } */
  @Put('order')
  saveOrder(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Body() body: { exerciseIds?: unknown; layout?: unknown; documents?: unknown },
  ) {
    return this.svc.saveOrder(lessonId, blockId, body);
  }

  /** Dars ro'yxatidagi «Nashr / Qoralama»: { status, screen? , exerciseIds? } */
  @Put('status')
  setStatus(
    @Param('lessonId') lessonId: string,
    @Param('blockId') blockId: string,
    @Body() body: { status: unknown; screen?: string | null; exerciseIds?: string[] | null },
  ) {
    return this.svc.setStatus(lessonId, blockId, body);
  }
}
