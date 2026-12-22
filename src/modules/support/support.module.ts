import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GuardModule } from '@my/common';
import { FeedbackReport, SupportMessage } from 'src/common/core/entitys/support.entity';
import { NotificationsModule } from '../notifications/notifications.module';
import { ChatModule } from '../chat/chat.module';
import { AdminFeedbackController, SupportController, TeacherSupportController } from './support.controller';
import { SupportService } from './support.service';

@Module({
  imports: [GuardModule, NotificationsModule, ChatModule, TypeOrmModule.forFeature([SupportMessage, FeedbackReport])],
  providers: [SupportService],
  controllers: [SupportController, TeacherSupportController, AdminFeedbackController],
})
export class SupportModule {}
