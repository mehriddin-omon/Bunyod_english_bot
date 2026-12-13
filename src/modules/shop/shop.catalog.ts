/**
 * DO'KON KATALOGI (2026-12-12) — coin evaziga sotiladigan tovarlar.
 *
 * Narx va tovar ro'yxati FAQAT shu yerda. Kod ilovadagi `settings/themes.ts`
 * kalitlari bilan bir xil: `effect:<EffectId>`, `backdrop:<BackdropId>`.
 * `active: false` — do'konda ko'rinmaydi va sotilmaydi (sotib olganlarda qoladi).
 *
 * ORQA FONLAR (shimol yog'dusi va keyingilari) BEPUL — `active: false`, ilova ham qulflamaydi.
 * Qoida: «Avtomatik» rejimdagi mavsumiy effekt (masalan dekabrda qor) hamma uchun BEPUL.
 * Sotib olish — effektni yil bo'yi qo'lda tanlash huquqi.
 */
export type ShopItemKind = 'effect' | 'backdrop';

export interface ShopItem {
  code: string;
  kind: ShopItemKind;
  title: string;
  description: string;
  price: number;
  active: boolean;
  /** «Tez kunda» — do'konda qulf ostida ko'rinadi, SOTILMAYDI (1.4.0 da faqat qor sotiladi) */
  comingSoon?: boolean;
  /** Ro'yxatdagi tartib (kichigi tepada) */
  order: number;
}

export const SHOP_ITEMS: ShopItem[] = [
  {
    code: 'effect:snow',
    kind: 'effect',
    title: "Qor yog'ishi",
    description: "Ekranda qor parchalari yog'adi, bosilsa yoriladi. Yil bo'yi yoqib qo'yish mumkin.",
    price: 1500,
    active: true,
    order: 1,
  },
  {
    code: 'effect:newyear',
    kind: 'effect',
    title: 'Yangi yil',
    description: 'Qor va yulduzchalar, bosilsa salyut.',
    price: 1500,
    active: true,
    comingSoon: true,
    order: 2,
  },
  {
    code: 'effect:ramadan',
    kind: 'effect',
    title: 'Ramazon',
    description: 'Hilol va yulduzlar, bosilsa sakkiz qirrali yulduz.',
    price: 1500,
    active: true,
    comingSoon: true,
    order: 3,
  },
  {
    code: 'effect:spring',
    kind: 'effect',
    title: 'Bahor',
    description: 'Gul barglari, bosilsa gul ochiladi.',
    price: 1500,
    active: true,
    comingSoon: true,
    order: 4,
  },
  {
    code: 'backdrop:aurora',
    kind: 'backdrop',
    title: "Shimol yog'dusi",
    description: "Orqa fonda sekin suzuvchi rangli nur. Qorong'i mavzuda ko'rinadi.",
    price: 2000,
    // Orqa fonlar BEPUL (Mehriddin, 2026-12-12) — do'konda sotilmaydi
    active: false,
    order: 5,
  },
];

export const shopItem = (code: string) => SHOP_ITEMS.find((i) => i.code === code);
