import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { ValidateBy, ValidateIf, ValidationArguments } from 'class-validator';

/**
 * ISM MAJBURIY (2026-12-06). Oldin DTO larda faqat `@IsString()` turardi — bo'sh "" yoki
 * "   " ham o'tib ketardi, `@IsOptional()` esa `null` ni ham o'tkazib yuborardi. Natijada
 * teacher panelida ismsiz («?») o'quvchilar paydo bo'lgan.
 *
 * Qoidalar: bo'shliqlar kesiladi (ichkaridagi bir nechta bo'shliq — bitta), 2–50 belgi,
 * kamida bitta harf (lotin, kirill va h.k. — `\p{L}`). Ilovadagi nusxasi:
 * `ilova/src/utils/personName.ts` — ikkalasi bir xil bo'lsin.
 */
export const PERSON_NAME_MIN = 2;
export const PERSON_NAME_MAX = 50;

const normalize = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;

/** Xato sababi (o'zbekcha); to'g'ri bo'lsa null. Bitta xabar qaytadi — ilova uni to'g'ridan-to'g'ri ko'rsatadi. */
export function personNameError(value: unknown, label = 'Ism'): string | null {
  if (typeof value !== 'string' || !value.trim()) return `${label} kiritilmagan`;
  const v = value.trim();
  if (v.length < PERSON_NAME_MIN || v.length > PERSON_NAME_MAX) {
    return `${label} ${PERSON_NAME_MIN}–${PERSON_NAME_MAX} ta belgidan iborat bo'lishi kerak`;
  }
  if (!/\p{L}/u.test(v)) return `${label}da kamida bitta harf bo'lishi kerak`;
  return null;
}

function nameRules(label: string) {
  return [
    Transform(normalize),
    ValidateBy({
      name: 'isPersonName',
      validator: {
        validate: (v: unknown) => personNameError(v, label) === null,
        defaultMessage: (args?: ValidationArguments) => personNameError(args?.value, label) ?? '',
      },
    }),
  ];
}

/** Majburiy ism (ro'yxatdan o'tish, o'quvchi/foydalanuvchi yaratish) */
export function IsPersonName(label = 'Ism') {
  return applyDecorators(...nameRules(label));
}

/**
 * Tahrirlashda: maydon yuborilmasa — o'zgarmaydi; yuborilsa — bo'sh/null bo'lishi mumkin EMAS.
 * (`@IsOptional()` null ni ham o'tkazardi, shuning uchun `ValidateIf(v !== undefined)`.)
 */
export function IsOptionalPersonName(label = 'Ism') {
  return applyDecorators(
    ValidateIf((_o, v) => v !== undefined),
    ...nameRules(label),
  );
}
