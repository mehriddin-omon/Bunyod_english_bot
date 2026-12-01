import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

const VOICE_ID = /^[A-Za-z0-9]{10,64}$/;
const VOICE_ID_MSG = "Ovoz ID'si noto'g'ri (ElevenLabs'dagi 20 belgili ID, masalan tnSpp4vdxKPjI9w0GnoV)";

/** POST /teacher/ai/voices */
export class CreateTtsVoiceDto {
  @IsString()
  @Matches(VOICE_ID, { message: VOICE_ID_MSG })
  voiceId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsIn(['female', 'male', 'neutral', null])
  gender?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  accent?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string | null;
}

/** PUT /teacher/ai/voices/:id */
export class UpdateTtsVoiceDto {
  @IsOptional()
  @IsString()
  @Matches(VOICE_ID, { message: VOICE_ID_MSG })
  voiceId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsIn(['female', 'male', 'neutral', null])
  gender?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  accent?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string | null;
}

/** PUT /teacher/ai/sections/:section */
export class SetSectionVoiceDto {
  @IsUUID()
  voiceRef: string;
}

/** POST /teacher/ai/voices/:id/preview */
export class PreviewTtsVoiceDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  text?: string;
}
