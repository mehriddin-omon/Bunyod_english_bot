import { AchievementCondition } from 'src/common/utils/enum';

/**
 * YUTUQLAR KATALOGI (2026-12-12, Mehriddin tasdiqlagan dizayn:
 * «EduStar — Yutuqlar va coin muvozanati» canvas).
 *
 * MUVOZANAT QOIDALARI:
 *  - Bitta daraja ≤ 100 coin (bitta yaxshi darsdan kam). Hammasi jami ≈ 1 115 coin
 *    (kursning ~4%).
 *  - Yutuq coini (`XpSource.achievement`) hamyonga tushadi, lekin HAFTALIK reyting
 *    va liga hisobiga KIRMAYDI (rating.service da filtrlangan).
 *  - «Xazina» (jami coin) coin bermaydi — coin uchun coin aylanasi bo'lmasin.
 *  - Har daraja bir marta: `xp_transactions.reference_key = ach:<code>`.
 *
 * Kod (`code`) o'zgartirilmaydi — bazadagi olingan yutuqlar shunga bog'langan.
 * Coin yoki shartni o'zgartirish mumkin: server ishga tushganda qayta sinxronlanadi.
 */

export type AchievementCategory =
  | 'kurs'
  | 'izchillik'
  | 'lugat'
  | 'mahorat'
  | 'reyting'
  | 'mangu'
  | 'jamoa'
  | 'xazina'
  | 'sirli';

export const CATEGORY_TITLES: Record<AchievementCategory, string> = {
  kurs: "Kurs yo'li",
  izchillik: 'Izchillik',
  lugat: "Lug'at",
  mahorat: 'Mahorat',
  reyting: 'Reyting',
  mangu: 'Mangu',
  jamoa: 'Jamoa',
  xazina: 'Xazina',
  sirli: 'Sirli',
};

export interface SeriesTier {
  /** shart qiymati (metrika shu qiymatga yetganda ochiladi) */
  value: number;
  coin: number;
  /** daraja tavsifi: «7 kun ketma-ket shug'ullanish» */
  label: string;
  certificate?: boolean;
}

export interface AchievementSeries {
  code: string;
  category: AchievementCategory;
  title: string;
  /** seriya umumiy tavsifi */
  description: string;
  icon: string;
  metric: AchievementCondition;
  tiers: SeriesTier[];
  secret?: boolean;
}

const t = (
  value: number,
  coin: number,
  label: string,
  certificate = false,
): SeriesTier => ({
  value,
  coin,
  label,
  certificate,
});

export const ACHIEVEMENT_SERIES: AchievementSeries[] = [
  {
    code: 'yol',
    category: 'kurs',
    title: "Yo'l boshi",
    icon: 'book',
    description: 'Tugatilgan darslar soni',
    metric: AchievementCondition.lessons,
    tiers: [
      t(1, 5, 'Birinchi dars'),
      t(10, 10, '10 ta dars'),
      t(25, 20, '25 ta dars'),
      t(50, 35, '50 ta dars'),
      t(100, 60, '100 ta dars'),
    ],
  },
  {
    code: 'choqqi',
    category: 'kurs',
    title: "Cho'qqi",
    icon: 'flag',
    description:
      "Bo'limni to'liq tugatish — har bo'lim bitta zabt etilgan cho'qqi",
    metric: AchievementCondition.units,
    tiers: [1, 2, 3, 4, 5, 6].map((n) =>
      t(n, 25, `${n}-bo'lim tugatildi`, true),
    ),
  },
  {
    code: 'olov',
    category: 'izchillik',
    title: 'Olov',
    icon: 'flame',
    description:
      "Ketma-ket faol kunlar: har kuni kamida bitta mashq, lug'at sinovi yoki Mangu",
    metric: AchievementCondition.streak,
    tiers: [
      t(3, 5, '3 kun ketma-ket'),
      t(7, 10, '7 kun ketma-ket'),
      t(14, 20, '14 kun ketma-ket'),
      t(30, 40, '30 kun ketma-ket', true),
      t(100, 100, '100 kun ketma-ket', true),
    ],
  },
  {
    code: 'soz',
    category: 'lugat',
    title: "So'z boyligi",
    icon: 'cards',
    description: "«Mustahkam» bosqichiga yetgan so'zlar",
    metric: AchievementCondition.vocabulary,
    tiers: [
      t(50, 5, "50 ta mustahkam so'z"),
      t(150, 10, "150 ta mustahkam so'z"),
      t(500, 25, "500 ta mustahkam so'z"),
      t(1000, 40, "1000 ta mustahkam so'z", true),
      t(2000, 60, "2000 ta mustahkam so'z"),
    ],
  },
  {
    code: 'aniq',
    category: 'lugat',
    title: 'Aniq nishon',
    icon: 'target',
    description: 'Coinli sinovni 1-urinishda xatosiz topshirish',
    metric: AchievementCondition.coin_test_perfect,
    tiers: [
      t(1, 10, '1 marta xatosiz'),
      t(5, 20, '5 marta xatosiz'),
      t(15, 30, '15 marta xatosiz'),
    ],
  },
  {
    code: 'mukammal',
    category: 'mahorat',
    title: 'Mukammal',
    icon: 'star',
    description: 'Mashqni 1-urinishda 100% bajarish',
    metric: AchievementCondition.perfect_exercise,
    tiers: [
      t(1, 5, '1 ta mukammal mashq'),
      t(10, 15, '10 ta mukammal mashq'),
      t(30, 30, '30 ta mukammal mashq'),
    ],
  },
  {
    code: 'notiq',
    category: 'mahorat',
    title: 'Notiq',
    icon: 'mic',
    description: "Speaking ishi o'qituvchidan 3+ ball oldi",
    metric: AchievementCondition.speaking,
    tiers: [
      t(1, 5, '1 ta speaking ishi'),
      t(10, 15, '10 ta speaking ishi'),
      t(25, 30, '25 ta speaking ishi'),
    ],
  },
  {
    code: 'qalam',
    category: 'mahorat',
    title: 'Qalam',
    icon: 'pen',
    description: "Writing ishi o'qituvchidan 3+ ball oldi",
    metric: AchievementCondition.writing,
    tiers: [
      t(1, 5, '1 ta writing ishi'),
      t(10, 15, '10 ta writing ishi'),
      t(25, 30, '25 ta writing ishi'),
    ],
  },
  {
    code: 'liga',
    category: 'reyting',
    title: 'Liga',
    icon: 'shield',
    description: "Ligaga ko'tarilish (tushish yo'q)",
    metric: AchievementCondition.league,
    tiers: [
      t(1, 10, 'Kumush liga'),
      t(2, 20, 'Oltin liga'),
      t(3, 35, 'Platina liga'),
      t(4, 60, 'Olmos liga', true),
    ],
  },
  {
    code: 'hafta',
    category: 'reyting',
    title: 'Hafta qahramoni',
    icon: 'crown',
    description: "Guruhda haftaning 1-o'rni",
    metric: AchievementCondition.week_winner,
    tiers: [
      t(1, 10, "1 marta haftaning 1-o'rni"),
      t(5, 25, "5 marta haftaning 1-o'rni"),
      t(15, 50, "15 marta haftaning 1-o'rni", true),
    ],
  },
  {
    code: 'mangu',
    category: 'mangu',
    title: 'Mangu sardori',
    icon: 'swords',
    description: "Mangu bellashuvida 1-o'rin",
    metric: AchievementCondition.mangu_wins,
    tiers: [
      t(1, 5, "1 ta g'alaba"),
      t(10, 15, "10 ta g'alaba"),
      t(50, 40, "50 ta g'alaba"),
    ],
  },
  {
    code: 'ilhom',
    category: 'jamoa',
    title: 'Ilhomchi',
    icon: 'heart',
    description: "Lug'at izohlaringiz yig'gan jami like",
    metric: AchievementCondition.likes,
    tiers: [t(10, 5, '10 ta like'), t(100, 15, '100 ta like')],
  },
  {
    code: 'xazina',
    category: 'xazina',
    title: 'Xazina',
    icon: 'coin',
    description: "Jami yig'ilgan coin (coin bermaydi — faqat nishon)",
    metric: AchievementCondition.coins_total,
    tiers: [
      t(1000, 0, '1 000 coin'),
      t(5000, 0, '5 000 coin'),
      t(15000, 0, '15 000 coin', true),
    ],
  },
  {
    code: 'tong',
    category: 'sirli',
    title: 'Tonggi qush',
    icon: 'sunrise',
    secret: true,
    description: 'Soat 07:00 gacha dars qilish',
    metric: AchievementCondition.early_bird,
    tiers: [t(1, 5, "Erta tongda shug'ullandingiz")],
  },
  {
    code: 'tun',
    category: 'sirli',
    title: "Tungi boyo'g'li",
    icon: 'moon',
    secret: true,
    description: 'Soat 23:00 dan keyin dars qilish',
    metric: AchievementCondition.night_owl,
    tiers: [t(1, 5, "Kech tunda shug'ullandingiz")],
  },
  {
    code: 'qaytish',
    category: 'sirli',
    title: 'Qaytgan qahramon',
    icon: 'return',
    secret: true,
    description: '14+ kunlik tanaffusdan keyin qaytib kelish',
    metric: AchievementCondition.comeback,
    tiers: [t(1, 10, 'Tanaffusdan keyin qaytdingiz')],
  },
];

/** Matnda daraja raqam bilan yoziladi («Mukammal · 2-daraja»); daraja rangi faqat medalda, metall nomlari ishlatilmaydi */
export const TIER_NAMES = ['', '1-daraja', '2-daraja', '3-daraja', '4-daraja', '5-daraja', '6-daraja'];

export function tierCode(series: string, tier: number): string {
  return `${series}_${tier}`;
}
