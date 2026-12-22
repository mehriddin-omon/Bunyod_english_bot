import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { SupportService } from './support.service';
import { CreateFeedbackDto, SendSupportMessageDto, TeacherReplyDto, UpdateFeedbackDto } from './dto/support.dto';

/** Ilova «Yordam» tabi (2026-12-12): o'quvchi ↔ o'qituvchi shaxsiy suhbati va «Dasturchiga» */
@Controller('support')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get('thread')
  thread(@Req() req: any) {
    return this.support.studentThread(req.user);
  }

  @Post('thread/read')
  markRead(@Req() req: any) {
    return this.support.studentMarkRead(req.user);
  }

  @Post('messages')
  send(@Body() dto: SendSupportMessageDto, @Req() req: any) {
    return this.support.studentSend(req.user, dto);
  }

  @Post('feedback')
  feedback(@Body() dto: CreateFeedbackDto, @Req() req: any) {
    return this.support.createFeedback(req.user, dto);
  }

  /** «Dasturchiga» suhbati (2026-12-19): yuborilgan nosozlik/takliflar va javoblar */
  @Get('feedback')
  myFeedback(@Req() req: any) {
    return this.support.myFeedback(req.user);
  }
}

/** O'qituvchi paneli «Yordam xabarlari» */
@Controller('teacher/support')
@Roles(Role.teacher, Role.subTeacher, Role.admin, Role.superAdmin)
export class TeacherSupportController {
  constructor(private readonly support: SupportService) {}

  @Get('threads')
  threads(@Query('filter') filter: string | undefined, @Req() req: any) {
    return this.support.teacherThreads(req.user, filter);
  }

  @Get('unread')
  unread(@Req() req: any) {
    return this.support.teacherUnread(req.user);
  }

  @Get('threads/:studentId')
  thread(@Param('studentId', ParseUUIDPipe) studentId: string, @Req() req: any) {
    return this.support.teacherThread(req.user, studentId);
  }

  @Post('threads/:studentId/messages')
  reply(@Param('studentId', ParseUUIDPipe) studentId: string, @Body() dto: TeacherReplyDto, @Req() req: any) {
    return this.support.teacherReply(req.user, studentId, dto);
  }
}

/** Admin paneli «Nosozlik va takliflar» */
@Controller('admin/feedback')
@Roles(Role.admin, Role.superAdmin)
export class AdminFeedbackController {
  constructor(private readonly support: SupportService) {}

  @Get()
  list(@Query('status') status: string | undefined, @Query('kind') kind: string | undefined) {
    return this.support.adminFeedbackList({ status, kind });
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateFeedbackDto) {
    return this.support.adminFeedbackUpdate(id, dto);
  }
}
