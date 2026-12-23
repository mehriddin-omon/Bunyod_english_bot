/**
 * Mobil ilova relizlari — «Nima yangi» matni SHU YERDA yoziladi.
 *
 * Yangi reliz chiqarish tartibi:
 *  1. Ro'yxat BOSHIGA yangi yozuv qo'shiladi. `versionCode` — Play'ga yuklangan
 *     AAB'ning versionCode'i bilan AYNAN bir xil bo'lishi shart (eas build uni oshiradi).
 *  2. Backend deploy qilinadi — endi shu versiyani o'rnatganlar «Nima yangi» ni ko'radi.
 *  3. Play'da reliz hammaga chiqqach `.env` da `APP_ANDROID_LATEST_VERSION_CODE` shu
 *     versionCode'ga o'rnatiladi — eski versiyadagilarga «Yangi versiya bor» chiqadi.
 *  4. Eski versiya umuman ishlamay qolsa — `APP_ANDROID_MIN_VERSION_CODE` ko'tariladi
 *     (bundan pastdagilar majburan yangilaydi). Faqat Play'da reliz to'liq chiqqandan keyin!
 *
 * Matn qisqa bo'lsin: `title` — 2–3 so'z (taklif oynasida faqat shu chiqadi),
 * `text` — bitta gap. Bir relizda 2–4 ta band.
 */

export type ReleaseIcon =
  | 'rating'
  | 'dictionary'
  | 'offline'
  | 'lesson'
  | 'listening'
  | 'coin'
  | 'account'
  | 'fix'
  | 'star'
  | 'notifications'
  | 'video'
  | 'chat';

export interface ReleaseNote {
  icon: ReleaseIcon;
  title: string;
  text: string;
}

export interface AppRelease {
  versionCode: number;
  versionName: string;
  notes: ReleaseNote[];
}

/** 1.1.0 dagi yangiliklar — 1.1.1 da ham ko'rsatiladi (1.1.0 production'ga chiqmagan,
 *  foydalanuvchilar 1.0.x dan to'g'ridan-to'g'ri 1.1.1 ga o'tadi). */
const NOTES_1_1: ReleaseNote[] = [
  {
    icon: 'rating',
    title: "Reyting bo'limi",
    text: "Guruhdoshlar bilan bellashing — har hafta top 3 keyingi ligaga chiqadi.",
  },
  {
    icon: 'dictionary',
    title: "Oflayn lug'at",
    text: "So'zlarni internetsiz qidiring, talaffuzini tinglang va saqlab qo'ying.",
  },
  {
    icon: 'offline',
    title: 'Internetsiz darslar',
    text: 'Bir marta ochilgan dars, audio va rasmlar keyin internetsiz ham ochiladi.',
  },
  {
    icon: 'fix',
    title: 'Tuzatishlar',
    text: 'Bir nechta xatolar tuzatildi, ilova tezroq ishlaydi.',
  },
];

/** 1.2.0 — bildirishnomalar, onlayn (Zoom) darslar, guruh chati, speaking (2026-11) */
const NOTES_1_2: ReleaseNote[] = [
  {
    icon: 'notifications',
    title: "O'qituvchi xabarlari",
    text: "O'qituvchingiz xabari telefoningizga push bo'lib keladi — bosib, kerakli darsga o'tasiz.",
  },
  {
    icon: 'video',
    title: 'Onlayn darslar',
    text: "Zoom darsiga bitta tugma bilan qo'shiling, o'tkazib yuborgan darsingiz yozuvini ko'ring.",
  },
  {
    icon: 'chat',
    title: 'Guruh chati',
    text: "Guruhdoshlaringiz va o'qituvchingiz bilan ilova ichida yozishing.",
  },
  {
    icon: 'star',
    title: 'Speaking mashqlari',
    text: "Javobingizni ovoz bilan aytib yuboring — o'qituvchi baholaydi, yaxshi javob uchun coin olasiz.",
  },
];

/** 1.2.1 — yangi Lug'at bo'limi, kun iborasi, test qoliblari, push ulandi (2026-11) */
const NOTES_1_2_1: ReleaseNote[] = [
  {
    icon: 'dictionary',
    title: "Yangi Lug'at bo'limi",
    text: "So'zlar bilan tanishing, bo'laklab mashq qiling va coinli sinovdan o'ting.",
  },
  {
    icon: 'star',
    title: 'Kun iborasi',
    text: "Har kuni yangi ibora — tinglang, like bosing va o'z misolingizni izohda yozing.",
  },
  {
    icon: 'lesson',
    title: 'Yangi mashq turlari',
    text: "Darslarda o'qituvchingiz tayyorlagan yangi turdagi testlar paydo bo'ladi.",
  },
  {
    icon: 'notifications',
    title: 'Bildirishnomalar',
    text: "O'qituvchi xabari endi ilova yopiq bo'lsa ham telefoningizga keladi.",
  },
];

/** 1.2.2 — Telegram orqali kirish, «Ko'proq» bo'limi va sozlamalar, yangi nom (2026-11) */
const NOTES_1_2_2: ReleaseNote[] = [
  {
    icon: 'account',
    title: 'Telegram orqali kirish',
    text: "Login va parol yozmasdan, Telegram orqali bitta bosishda kirasiz va natijangizni saqlaysiz.",
  },
  {
    icon: 'star',
    title: 'Yangi nom va ko\'rinish',
    text: "Ilova yangi nom, yangi ikonka va yangilangan ekranlarga ega bo'ldi.",
  },
  {
    icon: 'fix',
    title: 'Sozlamalar',
    text: "«Ko'proq» bo'limida shrift turi va o'lchamini o'zingizga moslab olasiz.",
  },
  {
    icon: 'coin',
    title: 'Mashqlar uchun coin',
    text: "O'qituvchi tayyorlagan testlarda ham har to'g'ri javob uchun coin olasiz.",
  },
];

/** 1.2.3 — kirish ekranidagi yiqilish va Telegram orqali kirish tuzatildi (2026-11) */
const NOTES_1_2_3: ReleaseNote[] = [
  {
    icon: 'fix',
    title: 'Kirish tuzatildi',
    text: "Login yoki parol maydoniga bosilganda ilova yopilib qolardi — endi tuzatildi.",
  },
  {
    icon: 'account',
    title: 'Telegram orqali kirish',
    text: 'Telegram orqali kirish endi oxirigacha ishlaydi — tasdiqlagach ilovaga qaytasiz, xolos.',
  },
];

/** 1.2.4 — yangi nom EduStar, tuzatishlar va barqarorlik (2026-11) */
const NOTES_1_2_4: ReleaseNote[] = [
  {
    icon: 'star',
    title: 'Endi EduStar',
    text: "Ilova yangi nom oldi — EduStar. Darslaringiz, coinlaringiz va natijalaringiz joyida qoldi.",
  },
  {
    icon: 'fix',
    title: 'Tuzatishlar',
    text: "Ilova barqarorroq ishlaydi — topilgan xatolar tuzatildi.",
  },
];

/** 1.3.0 — bo'lim natijalari, grammatika videolari, yangilash majburiy (2026-12) */
const NOTES_1_3_0: ReleaseNote[] = [
  {
    icon: 'lesson',
    title: "Bo'lim natijalari",
    text: "Har bo'lim tugaganda natija ko'rinadi, dars esa hamma bo'lim 85% dan o'tganda yakunlanadi.",
  },
  {
    icon: 'video',
    title: 'Grammatika videolari',
    text: "Grammatikada video, qoida kartalari va mashqlar o'qituvchi tanlagan tartibda chiqadi.",
  },
  {
    icon: 'fix',
    title: 'Tuzatishlar',
    text: "Ishlangan mashq oxirgi javoblaringiz bilan ochiladi, topilgan xatolar tuzatildi.",
  },
];

/** 1.4.0 (versionCode 14, 2026-12). 14 avval 1.3.0 + push tuzatish uchun belgilangan edi,
 *  lekin u AAB build qilinmagan — 14 shu relizga berildi. Push tuzatishi ham shu relizda. */
const NOTES_1_4_0: ReleaseNote[] = [
  {
    icon: 'star',
    title: 'Yutuqlar',
    text: "Darslar, lug'at va Mangu uchun medallar yig'ing va coin oling.",
  },
  {
    icon: 'rating',
    title: 'Guruh bellashuvi',
    text: "Mangu'da butun guruh bilan bellashing, ball teng bo'lsa tezroq javob bergan yutadi.",
  },
  {
    icon: 'dictionary',
    title: "Yangi lug'at",
    text: "So'zlar to'plamlarda, sinonim va antonimlari bilan birga o'rganiladi.",
  },
  {
    icon: 'coin',
    title: "Do'kon",
    text: "Coinlarga qor va bayram effektlarini sotib oling, o'qituvchingizga Yordam bo'limidan yozing.",
  },
];

/** 1.5.0 — yangi dizayn, yagona Chat, lug'at xotirasi, yangi mashq turlari (2026-12) */
const NOTES_1_5_0: ReleaseNote[] = [
  {
    icon: 'star',
    title: "Yangi ko'rinish",
    text: "Bosh sahifa, darslar, lug'at va profil yangi dizaynda.",
  },
  {
    icon: 'chat',
    title: 'Yagona Chat',
    text: "Ustoz, guruh va EduStar hamjamiyati bilan yozishmalar endi bitta joyda.",
  },
  {
    icon: 'dictionary',
    title: "Aqlli lug'at",
    text: "Ilova har so'zni qanchalik eslab qolganingizni hisoblab, takrorlash vaqtini o'zi tanlaydi.",
  },
  {
    icon: 'lesson',
    title: 'Yangi mashqlar',
    text: "Darslarda jadval, ro'yxatdan tanlash va ochiq javobli mashqlar paydo bo'ladi.",
  },
];

/** versionCode 12 — 1.2.4 ning 2-build'i (2026-12-01, Play'da bor), shuning uchun 1.3.0 = 13. */
export const ANDROID_RELEASES: AppRelease[] = [
  { versionCode: 16, versionName: '1.5.0', notes: NOTES_1_5_0 },
  { versionCode: 15, versionName: '1.5.0', notes: NOTES_1_5_0 },
  { versionCode: 14, versionName: '1.4.0', notes: NOTES_1_4_0 },
  { versionCode: 13, versionName: '1.3.0', notes: NOTES_1_3_0 },
  { versionCode: 12, versionName: '1.2.4', notes: NOTES_1_2_4 },
  { versionCode: 11, versionName: '1.2.4', notes: NOTES_1_2_4 },
  { versionCode: 10, versionName: '1.2.3', notes: NOTES_1_2_3 },
  { versionCode: 9, versionName: '1.2.2', notes: NOTES_1_2_2 },
  { versionCode: 8, versionName: '1.2.1', notes: NOTES_1_2_1 },
  { versionCode: 6, versionName: '1.2.0', notes: NOTES_1_2 },
  { versionCode: 5, versionName: '1.1.1', notes: NOTES_1_1 },
  { versionCode: 4, versionName: '1.1.0', notes: NOTES_1_1 },
];

export const IOS_RELEASES: AppRelease[] = [];

export const STORE_URLS = {
  android: 'https://play.google.com/store/apps/details?id=uz.lenguara.app',
  ios: null as string | null,
};
