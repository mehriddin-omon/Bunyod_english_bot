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
  UseGuards,
} from '@nestjs/common';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { UserWordsService } from './user-words.service';
import {
  BulkCreateUserWordsDto,
  CreateUserWordDto,
  ReviewUserWordDto,
  UpdateUserWordDto,
} from './dto';

/**
 * MENING SO'ZLARIM (2026-11) — o'quvchi o'zi qo'shgan lug'at.
 * Statik yo'llar (`review`, `stats`, `bulk`) `:id` dan oldin e'lon qilinadi.
 */
@Controller('user-words')
@UseGuards(GuardService, RolesGuard)
@Roles(Role.student, Role.teacher, Role.admin)
export class UserWordsController {
  constructor(private readonly svc: UserWordsService) {}

  /** GET /user-words/stats */
  @Get('stats')
  stats(@Req() req: any) {
    return this.svc.stats(req.user.sub);
  }

  /** GET /user-words/review?limit=20 — SRS lentasi */
  @Get('review')
  review(@Req() req: any, @Query('limit') limit?: string) {
    return this.svc.review(req.user.sub, Number(limit) || undefined);
  }

  /** POST /user-words/bulk — ro'yxatdan ko'p so'z */
  @Post('bulk')
  bulk(@Req() req: any, @Body() body: BulkCreateUserWordsDto) {
    return this.svc.bulkCreate(req.user.sub, body.items);
  }

  /** GET /user-words?q=&offset=0&limit=50 */
  @Get()
  list(
    @Req() req: any,
    @Query('q') q?: string,
    @Query('offset') offset?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.list(req.user.sub, {
      q,
      offset: Number(offset) || 0,
      limit: Number(limit) || 50,
    });
  }

  /** POST /user-words — bitta so'z */
  @Post()
  create(@Req() req: any, @Body() dto: CreateUserWordDto) {
    return this.svc.create(req.user.sub, dto);
  }

  /** POST /user-words/:id/review — SRS natija */
  @Post(':id/review')
  review1(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReviewUserWordDto,
  ) {
    return this.svc.review1(req.user.sub, id, body.correct);
  }

  @Put(':id')
  update(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserWordDto,
  ) {
    return this.svc.update(req.user.sub, id, dto);
  }

  @Delete(':id')
  remove(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(req.user.sub, id);
  }
}

/** Teacher / admin — o'quvchining shaxsiy lug'atini ko'rish (read-only) */
@Controller('teacher/user-words')
@UseGuards(GuardService, RolesGuard)
@Roles(Role.teacher, Role.subTeacher, Role.admin, Role.superAdmin)
export class UserWordsTeacherController {
  constructor(private readonly svc: UserWordsService) {}

  /** GET /teacher/user-words/:studentId?offset=&limit= */
  @Get(':studentId')
  list(
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Query('offset') offset?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.listByUser(studentId, {
      offset: Number(offset) || 0,
      limit: Number(limit) || 50,
    });
  }

  @Get(':studentId/stats')
  stats(@Param('studentId', ParseUUIDPipe) studentId: string) {
    return this.svc.stats(studentId);
  }
}
