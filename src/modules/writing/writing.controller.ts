import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { LessonAccessGuard } from 'src/common/guard/lesson-access.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { GradeWritingDto, SubmitWritingDto, WritingService } from './writing.service';

type AuthReq = { user: { sub: string; role: string } };

/** WRITING — o'quvchi API'si (ilova). `LessonAccessGuard` — mehmon/ketma-ket qulf */
@Controller('writing')
@UseGuards(GuardService, RolesGuard)
@Roles(Role.student)
export class WritingController {
  constructor(private readonly writing: WritingService) {}

  /** GET /writing/lessons/:lessonId — topshiriqlar + mening ishlarim */
  @Get('lessons/:lessonId')
  @UseGuards(LessonAccessGuard)
  forLesson(@Req() req: AuthReq, @Param('lessonId', ParseUUIDPipe) lessonId: string) {
    return this.writing.forLesson(req.user.sub, lessonId);
  }

  /** POST /writing/lessons/:lessonId — `{ taskId, itemNo, text, timeSpentSec }` */
  @Post('lessons/:lessonId')
  @UseGuards(LessonAccessGuard)
  submit(@Req() req: AuthReq, @Param('lessonId', ParseUUIDPipe) lessonId: string, @Body() body: SubmitWritingDto) {
    return this.writing.submit(req.user.sub, lessonId, body);
  }

  /** POST /writing/:id/seen — baho / qaytarish ko'rildi */
  @Post(':id/seen')
  seen(@Req() req: AuthReq, @Param('id', ParseUUIDPipe) id: string) {
    return this.writing.markSeen(req.user.sub, id);
  }
}

/** Teacher panel: writing ishlarini tekshirish va baholash */
@Controller('teacher/writing')
@UseGuards(GuardService, RolesGuard)
@Roles(Role.teacher, Role.subTeacher, Role.admin, Role.superAdmin)
export class WritingTeacherController {
  constructor(private readonly writing: WritingService) {}

  /** GET /teacher/writing?status=pending|returned|graded&lessonId=&search=&page= */
  @Get()
  list(
    @Req() req: AuthReq,
    @Query('status') status?: string,
    @Query('lessonId') lessonId?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
  ) {
    return this.writing.list(req.user, { status, lessonId, search, page: Number(page) || 1 });
  }

  /** GET /teacher/writing/stats?lessonId= (`:id` dan OLDIN turishi shart) */
  @Get('stats')
  stats(@Req() req: AuthReq, @Query('lessonId') lessonId?: string) {
    return this.writing.stats(req.user, lessonId);
  }

  @Get(':id')
  detail(@Req() req: AuthReq, @Param('id', ParseUUIDPipe) id: string) {
    return this.writing.detail(req.user, id);
  }

  /** PUT /teacher/writing/:id/grade — `final: true` bo'lsa o'quvchiga yuboriladi */
  @Put(':id/grade')
  grade(@Req() req: AuthReq, @Param('id', ParseUUIDPipe) id: string, @Body() body: GradeWritingDto) {
    return this.writing.grade(req.user, id, body);
  }

  /** POST /teacher/writing/:id/return — qayta yozishga qaytarish */
  @Post(':id/return')
  returnToStudent(@Req() req: AuthReq, @Param('id', ParseUUIDPipe) id: string, @Body() body: GradeWritingDto) {
    return this.writing.returnToStudent(req.user, id, body);
  }
}
