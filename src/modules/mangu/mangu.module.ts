import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GuardModule } from '@my/common';
import { ManguMatch } from 'src/common/core/entitys/mangu-match.entity';
import { Lesson } from 'src/common/core/entitys/lesson.entity';
import { LessonProgress } from 'src/common/core/entitys/lesson-progress.entity';
import { ManguController } from './mangu.controller';
import { ManguService } from './mangu.service';
import { ManguGameService } from './mangu-game.service';
import { GamificationModule } from '../gamification/gamification.module';
import { PushModule } from '../push/push.module';

@Module({
  imports: [
    GuardModule,
    PushModule, // guruhdoshga so'rov push'i (ilova yopiq bo'lsa)
    GamificationModule, // XpService — har to'g'ri javob va g'alaba bonusi
    TypeOrmModule.forFeature([ManguMatch, Lesson, LessonProgress]),
  ],
  controllers: [ManguController],
  providers: [ManguService, ManguGameService],
  exports: [ManguService, ManguGameService],
})
export class ManguModule {}
