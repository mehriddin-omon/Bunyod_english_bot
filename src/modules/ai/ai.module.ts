import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GuardModule } from '@my/common';
import { AiSession, AiTurn, AiUserSettings } from 'src/common/core/entitys/ai.entity';
import { LessonAiCard } from 'src/common/core/entitys/lesson-ai-card.entity';
import { AiLearnerProfile } from 'src/common/core/entitys/ai-learner-profile.entity';
import { LessonGatingModule } from 'src/common/services/lesson-gating.module';
import { LessonsModule } from '../lessons/lessons.module';
import { TtsModule } from '../tts/tts.module';
import { AdminAiController, AiController, TeacherAiCardController, TeacherAiChatsController } from './ai.controller';
import { AiCardsService } from './ai-cards.service';
import { AiAdminService } from './ai-admin.service';
import { AiService } from './ai.service';
import { ClaudeClient } from './claude.client';

/**
 * PROFESSOR DINO — AI ovozli suhbat (2026-12-21).
 * STT va ovoz — `TtsModule` dagi `ElevenLabsClient` (o'quvchi kaliti), ovoz tanlash — `TtsVoicesService.voiceIdForDino`,
 * LLM — `ClaudeClient` (`ANTHROPIC_API_KEY`, `AI_MODEL`). Feature flag: `AI_ENABLED`.
 */
@Module({
  imports: [
    GuardModule,
    TypeOrmModule.forFeature([AiSession, AiTurn, AiUserSettings, LessonAiCard, AiLearnerProfile]),
    TtsModule,
    LessonGatingModule,
    // Salomda dars bo'limlari holati (getLesson)
    LessonsModule,
  ],
  providers: [AiService, AiAdminService, AiCardsService, ClaudeClient],
  controllers: [AiController, TeacherAiChatsController, AdminAiController, TeacherAiCardController],
})
export class AiModule {}
