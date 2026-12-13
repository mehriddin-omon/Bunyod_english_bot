import { ArrayMinSize, ArrayMaxSize, IsArray, IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ManguMode, ManguOpponentKind, ManguVocabType } from 'src/common/core/entitys/mangu-match.entity';

export class ManguOpponentDto {
  @IsEnum(ManguOpponentKind)
  kind: ManguOpponentKind;

  /** `kind='invite'` da — guruhdoshning user id'si */
  @IsOptional()
  @IsUUID()
  userId?: string;
}

export class CreateManguMatchDto {
  @IsEnum(ManguMode)
  mode: ManguMode;

  /** Faqat `mode='vocab'` da ishlatiladi — bir yoki bir nechta tur */
  @IsArray()
  @IsEnum(ManguVocabType, { each: true })
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  types: ManguVocabType[];

  /** Dars id'lari — o'quvchiga ochiq bo'lishi SHART (service tekshiradi) */
  @IsArray()
  @IsUUID('all', { each: true })
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  lessonIds: string[];

  /** Nechta so'z chiqsin */
  @IsInt()
  @Min(5)
  @Max(50)
  wordCount: number;

  /**
   * MANGU 3.0 (2026-12-12): chaqiriladigan guruhdoshlar — bitta yoki bir nechta
   * («Butun guruh» — ilova hamma onlayn guruhdoshni shu ro'yxatga qo'yadi).
   */
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  @ArrayMinSize(1)
  @ArrayMaxSize(60)
  opponentIds?: string[];

  /** Eski ilova (1×1): `{ kind: 'invite', userId }` — `opponentIds` bo'lmasa shu ishlatiladi */
  @IsOptional()
  @ValidateNested()
  @Type(() => ManguOpponentDto)
  opponent?: ManguOpponentDto;
}

export class AcceptByCodeDto {
  @IsString()
  code: string;
}
