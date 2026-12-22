import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GuardModule } from '@my/common';
import { HelpArticle } from 'src/common/core/entitys/help-article.entity';
import { User } from 'src/common/core/entitys/user.entity';
import { HelpService } from './help.service';
import { HelpController, HelpTeacherController } from './help.controller';

/** «QANDAY ISHLAYDI» qo'llanmasi (2026-12-20) — maqolalar backendda, teacher paneldan tahrirlanadi */
@Module({
  imports: [GuardModule, TypeOrmModule.forFeature([HelpArticle, User])],
  providers: [HelpService],
  controllers: [HelpController, HelpTeacherController],
})
export class HelpModule {}
