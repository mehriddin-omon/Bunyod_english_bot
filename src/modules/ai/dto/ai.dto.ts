import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { AI_LEVELS, AI_MINUTES, AI_MOOD_IDS, AI_SCENARIOS, AI_SPEED_MAX, AI_SPEED_MIN } from '../ai.constants';

/** PUT /ai/settings — hammasi ixtiyoriy */
export class AiSettingsDto {
  @IsOptional()
  @IsIn(AI_MOOD_IDS)
  mood?: string;

  @IsOptional()
  @IsIn(['male', 'female'])
  voiceGender?: 'male' | 'female';

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(AI_SPEED_MIN)
  @Max(AI_SPEED_MAX)
  speed?: number;

  @IsOptional()
  @IsBoolean()
  translate?: boolean;

  @IsOptional()
  @IsBoolean()
  correctNow?: boolean;

  /** ESKIRGAN (2026-12-22): «suhbat davomiyligi» olib tashlangan — eski ilova yuborsa 400 bo'lmasin deb qabul qilinadi, ishlatilmaydi */
  @IsOptional()
  @Type(() => Number)
  @IsIn([...AI_MINUTES])
  minutes?: number;

  @IsOptional()
  @IsIn([...AI_LEVELS])
  level?: string;

  /** Birinchi ishlatishdagi rozilik oynasi «Roziman» */
  @IsOptional()
  @IsBoolean()
  consent?: boolean;
}

/** POST /ai/sessions — sozlamalar (berilmaganlari saqlangan sozlamadan) + mavzu */
export class StartAiSessionDto extends AiSettingsDto {
  @IsOptional()
  @IsIn(['lesson', 'free'])
  topicType?: 'lesson' | 'free';

  @IsOptional()
  @IsUUID()
  lessonId?: string;

  @IsOptional()
  @IsIn(AI_SCENARIOS.map((s) => s.id))
  scenario?: string;
}

/** POST /ai/chat/turn — multipart: `audio` fayl + `sessionId` */
export class AiTurnDto {
  @IsUUID()
  sessionId: string;
}

/** POST /ai/sessions/:id/end */
export class EndAiSessionDto {
  @IsOptional()
  @IsIn(['student', 'time_up'])
  reason?: 'student' | 'time_up';
}
