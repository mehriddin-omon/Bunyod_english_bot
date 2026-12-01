import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GuardModule } from '@my/common';
import { LessonWritingTask } from 'src/common/core/entitys/lesson-writing-task.entity';
import { WritingSubmission } from 'src/common/core/entitys/writing-submission.entity';
import { LessonScoreModule } from 'src/common/services/lesson-score.module';
import { LessonGatingModule } from 'src/common/services/lesson-gating.module';
import { GamificationModule } from '../gamification/gamification.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WritingService } from './writing.service';
import { WritingController, WritingTeacherController } from './writing.controller';

/**
 * WRITING (2026-11): teacher topshiriq beradi (dars muharriri → Writing) → o'quvchi ilovada yozadi →
 * teacher 5 mezon bo'yicha baholaydi (`/teacher/writing`). Speaking moduli bilan bir xil tuzilma.
 */
@Module({
  imports: [
    GuardModule,
    TypeOrmModule.forFeature([LessonWritingTask, WritingSubmission]),
    GamificationModule,
    LessonScoreModule,
    LessonGatingModule,
    NotificationsModule,
  ],
  providers: [WritingService],
  controllers: [WritingController, WritingTeacherController],
})
export class WritingModule {}
