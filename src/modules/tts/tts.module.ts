import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GuardModule } from '@my/common';
import { TtsAudio } from 'src/common/core/entitys/tts-audio.entity';
import { TtsSectionVoice, TtsVoice } from 'src/common/core/entitys/tts-voice.entity';
import { ElevenLabsClient } from './elevenlabs.client';
import { TtsService } from './tts.service';
import { TtsController } from './tts.controller';
import { TtsVoicesService } from './tts-voices.service';
import { TtsVoicesController } from './tts-voices.controller';

/**
 * TALAFFUZ (2026-11): ElevenLabs + `tts_audio` keshi; AI ovozlar (`tts_voices`, `tts_section_voices`).
 * Boshqa modullar `TtsService` ni import qiladi.
 */
@Module({
  imports: [GuardModule, TypeOrmModule.forFeature([TtsAudio, TtsVoice, TtsSectionVoice])],
  providers: [ElevenLabsClient, TtsService, TtsVoicesService],
  controllers: [TtsController, TtsVoicesController],
  exports: [TtsService, ElevenLabsClient, TtsVoicesService],
})
export class TtsModule {}
