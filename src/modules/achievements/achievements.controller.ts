import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { AchievementsService } from './achievements.service';

@Controller('achievements')
@UseGuards(GuardService, RolesGuard)
export class AchievementsController {
  constructor(private readonly achievements: AchievementsService) {}

  /** GET /achievements/my?summary=1 — seriyalar, darajalar, progress (summary=1: faqat yig'ma) */
  @Get('my')
  @Roles(Role.student)
  my(@Req() req: any, @Query('summary') summary?: string) {
    return this.achievements.getOverview(req.user.sub, {
      evaluate: true,
      summaryOnly: summary === '1' || summary === 'true',
    });
  }

  /** GET /achievements/unseen — hali ko'rsatilmagan yangi yutuqlar («Yangi yutuq» oynasi) */
  @Get('unseen')
  @Roles(Role.student)
  unseen(@Req() req: any) {
    return this.achievements.getUnseen(req.user.sub);
  }

  /** POST /achievements/seen {codes?: string[]} — oyna ko'rildi */
  @Post('seen')
  @Roles(Role.student)
  seen(@Req() req: any, @Body('codes') codes?: string[]) {
    return this.achievements.markSeen(req.user.sub, codes);
  }

  /** GET /achievements/users/:id — o'qituvchi o'quvchi yutuqlarini ko'radi */
  @Get('users/:id')
  @Roles(Role.teacher, Role.subTeacher, Role.admin, Role.superAdmin)
  forUser(@Param('id', ParseUUIDPipe) id: string) {
    return this.achievements.getOverview(id, { evaluate: false });
  }
}
