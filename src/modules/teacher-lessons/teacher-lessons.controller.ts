import { Controller, Get, Post, Put, Delete, Body, Param, Query, Req, UseGuards, HttpCode, HttpStatus } from '@nestjs/common';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { TeacherLessonsService } from './teacher-lessons.service';
import { BlocksService } from './blocks.service';
import { CreateLessonDto } from './dto/create-lesson.dto';
import { UpdateLessonDto } from './dto/update-lesson.dto';

@Controller('teacher')
@UseGuards(GuardService, RolesGuard)
export class TeacherLessonsController {
  constructor(
    private readonly svc: TeacherLessonsService,
    private readonly blocks: BlocksService,
  ) {}

  @Get('lessons')
  @Roles(Role.teacher, Role.admin)
  getLessons(@Query() query: any, @Req() req: { user: { sub: string; role: string } }) {
    return this.svc.getLessons(query, req.user);
  }

  /** GET /teacher/lessons/overview — Bento kartalari (`lessons/:id` dan OLDIN turishi shart) */
  @Get('lessons/overview')
  @Roles(Role.teacher, Role.admin)
  getOverview(@Req() req: any) {
    return this.svc.getOverview(req.user);
  }

  @Post('lessons')
  @Roles(Role.teacher, Role.admin)
  @HttpCode(HttpStatus.CREATED)
  createLesson(@Body() dto: CreateLessonDto) {
    return this.svc.createLesson(dto);
  }

  /** GET /teacher/lessons/:id/stats — dars muharriri KPI (o'quvchilar natijasi), o'z so'rovi */
  @Get('lessons/:id/stats')
  @Roles(Role.teacher, Role.admin)
  getLessonStats(@Param('id') id: string, @Req() req: { user: { sub: string; role: string } }) {
    return this.svc.getLessonStats(id, req.user);
  }

  /** Bloklar `GET .../blocks` bilan bir xil manbadan — video, speaking va mashqlar xulosasi bilan */
  @Get('lessons/:id')
  @Roles(Role.teacher, Role.admin)
  async getLessonById(@Param('id') id: string) {
    const lesson = await this.svc.getLessonById(id);
    return { ...lesson, blocks: await this.blocks.getBlocks(id) };
  }

  @Put('lessons/:id')
  @Roles(Role.teacher, Role.admin)
  updateLesson(@Param('id') id: string, @Body() dto: UpdateLessonDto) {
    return this.svc.updateLesson(id, dto);
  }

  @Delete('lessons/:id')
  @Roles(Role.teacher, Role.admin)
  deleteLesson(@Param('id') id: string) {
    return this.svc.deleteLesson(id);
  }

  @Put('lessons/:id/publish')
  @Roles(Role.teacher, Role.admin)
  publishLesson(@Param('id') id: string) {
    return this.svc.publishLesson(id);
  }

  @Put('lessons/:id/draft')
  @Roles(Role.teacher, Role.admin)
  revertToDraft(@Param('id') id: string) {
    return this.svc.revertToDraft(id);
  }

  @Post('lessons/:id/duplicate')
  @Roles(Role.teacher, Role.admin)
  @HttpCode(HttpStatus.CREATED)
  duplicateLesson(@Param('id') id: string) {
    return this.svc.duplicateLesson(id);
  }

  @Get('unit-numbers')
  @Roles(Role.teacher, Role.admin)
  getUnitNumbers() {
    return this.svc.getUnitNumbers();
  }
}
