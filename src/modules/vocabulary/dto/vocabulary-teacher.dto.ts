import {
  IsString, IsOptional, IsEnum, IsUUID, IsArray, ValidateNested, ArrayMinSize, ArrayMaxSize, MaxLength,
  ValidateIf, IsNotEmpty, IsIn, IsBoolean, Matches,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PartOfSpeech } from 'src/common/utils/enum';

export class UpdateWordDto {
  @IsOptional()
  @IsString()
  word?: string;

  @IsOptional()
  @IsString()
  ipa?: string;

  @IsOptional()
  @IsEnum(PartOfSpeech)
  pos?: PartOfSpeech;

  @IsOptional()
  @IsString()
  imageUrl?: string;
}

class ExampleItemDto {
  @IsString()
  englishText: string;

  @IsOptional()
  @IsString()
  uzbekText?: string;

  @IsOptional()
  @IsString()
  highlightWord?: string;
}

export class UpsertExamplesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ExampleItemDto)
  examples: ExampleItemDto[];
}

/** Kollokatsiya: «make a decision» = «qaror qabul qilmoq» */
export class CollocationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  en: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  uz?: string;
}

/**
 * Bitta MA'NO (bitta Excel qatori = bitta juftlik = bitta lenta kartasi).
 * Tarjima matni bo'linmaydi: «chashka, finjon» — bitta ma'no (javobda ikkalasi ham qabul qilinadi).
 * Sinonim/antonim bu yerda YO'Q — ular bazadagi ma'nolardan teacher tomonidan bog'lanadi.
 */
export class MeaningInputDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  word: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  ipa?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  translation: string;

  @IsOptional()
  @IsEnum(PartOfSpeech)
  pos?: PartOfSpeech;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  exampleEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  exampleUz?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => CollocationDto)
  collocations?: CollocationDto[];

  /** To'plam nomi (Sayohat, Oila…) — yo'q bo'lsa avtomatik yaratiladi */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageUrl?: string;
}

/** Darsning lug'atini yangi to'plam bilan almashtirish (eski so'zlar o'chmaydi) */
export class ReplaceLessonVocabularyDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => MeaningInputDto)
  words: MeaningInputDto[];
}

/** Excel qatori + ixtiyoriy «Dars» ustuni (1.2 yoki dars nomi) */
export class ImportRowDto extends MeaningInputDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  lesson?: string;
}

/**
 * Lug'at markazidan Excel yuklash (3 qadam: Qayerga → Tekshiruv → Natija).
 * target: `lesson` — hammasi bitta darsga (lessonId), `column` — «Dars» ustuni bo'yicha, `free` — darssiz.
 * mode: `add` — darsdagi so'zlarga qo'shiladi (bor ma'no o'tkazib yuboriladi), `replace` — dars lug'ati
 * yangi to'plam bilan almashtiriladi (eski so'zlar o'chmaydi). dryRun — faqat tekshiruv natijasi.
 */
export class ImportVocabularyDto {
  @IsIn(['lesson', 'column', 'free'])
  target: 'lesson' | 'column' | 'free';

  @ValidateIf((o) => o.target === 'lesson')
  @IsUUID()
  lessonId?: string;

  @IsIn(['add', 'replace'])
  mode: 'add' | 'replace';

  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => ImportRowDto)
  rows: ImportRowDto[];
}

/** Ma'noni (juftlikni) tahrirlash. categoryId: null — to'plamdan chiqarish; pos/imageUrl: '' — so'znikiga qaytish */
export class UpdatePairMetaDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  translation?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== '')
  @IsEnum(PartOfSpeech)
  pos?: PartOfSpeech | '';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageUrl?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => CollocationDto)
  collocations?: CollocationDto[];

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  categoryId?: string | null;

  /** categoryId o'rniga nom bilan: yo'q bo'lsa yaratiladi; '' — to'plamdan chiqarish */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  categoryName?: string;
}

// ─── Sinonim / antonim bog'lanishi ───────────────────────────────────────────

export class AddMeaningLinkDto {
  /** Bazadagi BOR ma'no (juftlik) — yo'q so'zni bog'lab bo'lmaydi */
  @IsUUID()
  targetPairId: string;

  @IsIn(['syn', 'ant'])
  kind: 'syn' | 'ant';
}

// ─── To'plamlar ──────────────────────────────────────────────────────────────

export class CreateCategoryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  icon?: string;

  @IsOptional()
  @Matches(/^#[0-9a-f]{6}$/i)
  color?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageUrl?: string;
}

export class UpdateCategoryDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name?: string;

  /** '' — ikonkani olib tashlash */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  icon?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== '')
  @Matches(/^#[0-9a-f]{6}$/i)
  color?: string;

  /** '' — rasmni olib tashlash (ikonka ko'rinadi) */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageUrl?: string;
}

export class ReorderCategoriesDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  ids: string[];
}

// ─── Lug'at markazi ──────────────────────────────────────────────────────────

/** Bir nechta ma'noni to'plamga berish (categoryId: null — to'plamdan chiqarish) */
export class AssignCategoryDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  pairIds: string[];

  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  categoryId: string | null;
}

/** Tanlangan ma'nolarni darsning faol lug'atiga nusxalash */
export class AddPairsToLessonDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  pairIds: string[];

  @IsUUID()
  lessonId: string;
}

/** Bir nechta ma'noni (juftlikni) o'chirish — «Darsdan chiqarish» */
export class RemovePairsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  pairIds: string[];
}
