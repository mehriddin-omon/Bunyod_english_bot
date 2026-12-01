import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class SubmitAnswerDto {
  @IsInt()
  @Min(0)
  @Max(99)
  idx: number;

  /** Javob matni. Variant tanlashda — variantning matni; yozishda — o'quvchi yozgan */
  @IsString()
  @MaxLength(200)
  value: string;

  /** Savol ekranida necha ms turgan — statistika/limitlash uchun */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600_000)
  elapsedMs?: number;
}
