import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateHelpArticleDto {
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: "slug: kichik lotin harf, raqam va '-' (masalan, lugat-foizi)",
  })
  @MaxLength(64)
  slug: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  section: string;

  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title: string;

  @IsString()
  @MaxLength(20000)
  body: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  orderIndex?: number;

  @IsOptional()
  @IsBoolean()
  published?: boolean;
}

export class UpdateHelpArticleDto {
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: "slug: kichik lotin harf, raqam va '-' (masalan, lugat-foizi)",
  })
  @MaxLength(64)
  slug?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  section?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  body?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  orderIndex?: number;

  @IsOptional()
  @IsBoolean()
  published?: boolean;
}
