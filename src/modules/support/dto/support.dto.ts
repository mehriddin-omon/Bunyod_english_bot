import { IsIn, IsObject, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class SendSupportMessageDto {
  /** Rasm bilan yuborilsa bo'sh bo'lishi mumkin */
  @IsString()
  @MaxLength(2000)
  body: string;

  /** /upload/image orqali yuklangan rasm (skrinshot) */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(/^\/uploads\/images\/[\w.-]+$/, { message: "Rasm manzili noto'g'ri" })
  imageUrl?: string;

  @IsOptional()
  @IsIn(['lesson', 'homework', 'other'])
  topic?: 'lesson' | 'homework' | 'other';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  context?: string;

  /** Dars havolasi {lessonId, tab?, title?} — xizmat tekshiradi */
  @IsOptional()
  @IsObject()
  contextRef?: { lessonId?: unknown; tab?: unknown; title?: unknown };
}

export class TeacherReplyDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  body: string;
}

export class CreateFeedbackDto {
  @IsIn(['bug', 'idea'])
  kind: 'bug' | 'idea';

  @IsString()
  @MinLength(3)
  @MaxLength(3000)
  body: string;

  @IsOptional()
  @IsObject()
  meta?: Record<string, unknown>;

  /** /upload/image orqali yuklangan skrinshot */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(/^\/uploads\/images\//, { message: "Skrinshot manzili noto'g'ri" })
  screenshotUrl?: string;
}

export class UpdateFeedbackDto {
  @IsOptional()
  @IsIn(['new', 'in_review', 'fixed', 'rejected'])
  status?: 'new' | 'in_review' | 'fixed' | 'rejected';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  adminNote?: string;

  /** Foydalanuvchiga javob — yuborilganda bildirishnoma bo'lib boradi */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reply?: string;
}
