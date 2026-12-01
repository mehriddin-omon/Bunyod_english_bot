import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsOptional, IsString, Length, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateUserWordDto {
  @IsString()
  @Length(1, 100)
  en: string;

  @IsString()
  @Length(1, 300)
  uz: string;

  @IsOptional()
  @IsString()
  @Length(0, 500)
  example?: string;
}

export class UpdateUserWordDto {
  @IsString()
  @Length(1, 300)
  uz: string;

  @IsOptional()
  @IsString()
  @Length(0, 500)
  example?: string;
}

export class BulkCreateUserWordsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CreateUserWordDto)
  items: CreateUserWordDto[];
}

export class ReviewUserWordDto {
  @IsBoolean()
  correct: boolean;
}
