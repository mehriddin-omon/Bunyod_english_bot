import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { HelpService } from './help.service';
import { CreateHelpArticleDto, UpdateHelpArticleDto } from './help.dto';

/** «Qanday ishlaydi» — o'quvchi (va xodimlar ko'rinishni tekshirishi uchun) */
@Controller('help')
@UseGuards(GuardService, RolesGuard)
@Roles(Role.student, Role.subTeacher, Role.teacher, Role.admin, Role.superAdmin)
export class HelpController {
  constructor(private readonly help: HelpService) {}

  /** GET /help/articles — nashr qilingan maqolalar (matni bilan) */
  @Get('articles')
  list() {
    return this.help.list();
  }

  /** GET /help/articles/:slug */
  @Get('articles/:slug')
  bySlug(@Param('slug') slug: string) {
    return this.help.bySlug(slug);
  }
}

/** Teacher panel → «Qanday ishlaydi» muharriri (teacher va undan yuqori) */
@Controller('teacher/help')
@UseGuards(GuardService, RolesGuard)
@Roles(Role.teacher, Role.admin, Role.superAdmin)
export class HelpTeacherController {
  constructor(private readonly help: HelpService) {}

  @Get('articles')
  list() {
    return this.help.teacherList();
  }

  @Post('articles')
  create(@Req() req: any, @Body() dto: CreateHelpArticleDto) {
    return this.help.create(req.user.sub, dto);
  }

  @Put('articles/:id')
  update(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateHelpArticleDto,
  ) {
    return this.help.update(req.user.sub, id, dto);
  }

  @Delete('articles/:id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.help.remove(id);
  }
}
