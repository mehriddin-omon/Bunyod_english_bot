import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import { ChunkedUploadService } from './chunked-upload.service';
import { StartVideoUploadDto } from './dto';

/** Katta videoni bo'laklab yuklash — faqat xodimlar. Bo'lak tanasi: `application/octet-stream`. */
@Roles(Role.superAdmin, Role.admin, Role.teacher, Role.subTeacher)
@Controller('upload/video/sessions')
export class ChunkedUploadController {
  constructor(private readonly service: ChunkedUploadService) {}

  @Post()
  start(@CurrentUser() user: { sub: string }, @Body() dto: StartVideoUploadDto) {
    return this.service.start({
      userId: user.sub,
      name: dto.name,
      size: dto.size,
      mime: dto.mime,
      lastModified: dto.lastModified,
    });
  }

  @Get(':id')
  status(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.service.status(user.sub, id);
  }

  @Put(':id/parts/:n')
  part(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Param('n', ParseIntPipe) n: number, @Req() req: Request) {
    return this.service.writePart(user.sub, id, n, req);
  }

  @Post(':id/complete')
  complete(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.service.complete(user.sub, id);
  }

  @Delete(':id')
  async cancel(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    await this.service.cancel(user.sub, id);
    return { id };
  }
}
