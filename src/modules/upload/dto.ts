import { IsInt, IsString, Max, MaxLength, Min } from 'class-validator';
import { MAX_VIDEO_SIZE } from './chunked-upload.service';

export class StartVideoUploadDto {
  @IsString()
  @MaxLength(500)
  name: string;

  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE, { message: 'Video hajmi 5 GB dan oshmasin' })
  size: number;

  @IsString()
  @MaxLength(100)
  mime: string;

  /** Faylning o'zgargan vaqti — chala yuklashni aynan shu fayl bilan davom ettirish uchun */
  @IsInt()
  @Min(0)
  lastModified: number;
}
