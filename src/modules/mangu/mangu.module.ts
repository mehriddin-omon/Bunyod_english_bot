import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GuardModule } from '@my/common';
import { ManguMatch } from 'src/common/core/entitys/mangu-match.entity';
import { ManguParticipant } from 'src/common/core/entitys/mangu-participant.entity';
import { Lesson } from 'src/common/core/entitys/lesson.entity';
import { LessonProgress } from 'src/common/core/entitys/lesson-progress.entity';
import { ManguController } from './mangu.controller';
import { ManguService } from './mangu.service';
import { ManguGameService } from './mangu-game.service';
import { GamificationModule } from '../gamification/gamification.module';
import { PushModule } from '../push/push.module';
import { LessonGatingModule } from 'src/common/services/lesson-gating.module';
import { ChatModule } from '../chat/chat.module';

@Module({
  imports: [
    GuardModule,
    PushModule, // guruhdoshga so'rov push'i (ilova yopiq bo'lsa)
    LessonGatingModule, // o'quvchi yetib kelgan darslar (Mangu darslar ro'yxati)
    GamificationModule, // XpService — o'rin coinlari (10/5/3, ikki kishida 5/3)
    ChatModule, // ChatBus — Socket.IO orqali jonli holat (mangu:update / mangu:invite)
    TypeOrmModule.forFeature([ManguMatch, ManguParticipant, Lesson, LessonProgress]),
  ],
  controllers: [ManguController],
  providers: [ManguService, ManguGameService],
  exports: [ManguService, ManguGameService],
})
export class ManguModule {}
