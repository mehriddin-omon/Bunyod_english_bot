import { IsString, IsUUID, Length, MinLength } from 'class-validator';

export class TelegramPollDto {
  @IsUUID()
  requestId: string;

  @IsString()
  @Length(32, 128)
  pollSecret: string;
}

/** Parolni Telegram orqali tiklash: poll + yangi parol (bot tasdiqlagach o'rnatiladi) */
export class TelegramResetPasswordDto extends TelegramPollDto {
  @IsString()
  @MinLength(8, { message: "Parol kamida 8 ta belgidan iborat bo'lishi kerak" })
  newPassword: string;
}
