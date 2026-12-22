/**
 * (2026-12-20) «QANDAY ISHLAYDI» qo'llanmasi: jadval + birinchi maqolalar (lug'at).
 * Maqolalar FAQAT jadval bo'sh bo'lsa qo'shiladi — o'qituvchi o'chirgan maqola qaytib kelmaydi.
 * Matnlar teacher panelda (`/teacher/help`) tahrirlanadi. Idempotent: migratsiya (1794200000000) va
 * ilova ishga tushganda (ensure-help-articles.ts) bajariladi.
 */
type Seed = {
  slug: string;
  section: string;
  title: string;
  order: number;
  body: string;
};

const LUGAT = "Lug'at";

export const HELP_SEED: Seed[] = [
  {
    slug: 'lugat-foizi',
    section: LUGAT,
    title: "So'z foizi nimani bildiradi",
    order: 1,
    body: `So'z kartasidagi halqa — **mustahkamlik**: so'z xotirangizda qanchalik uzoq saqlanishi.

## Qanday o'sadi
- Foiz **vaqt o'tib** to'g'ri eslaganingizda oshadi. Kecha o'rgangan so'zni bugun eslasangiz — o'sadi.
- Bir kunda shu so'zni qayta-qayta to'g'ri topish **mashq** hisoblanadi: foizni oshirmaydi. Har so'z uchun kunning **birinchi** javobi hisobga olinadi.
- Ertasi kuni, keyin bir necha kundan, keyin bir necha haftadan so'ng eslasangiz — so'z 100% ga yetadi.

## Qachon tushadi
- So'zni unutsangiz (xato javob) — foiz tushadi va so'z tezroq takrorga qaytadi. Oldin yaxshi bilgan so'zingiz tez tiklanadi.

## Belgilar
- **Bugun** — so'z bugun o'rganildi, foiz ertadan ko'rinadi.
- **Qiyin** — oxirgi javob xato bo'lgan yoki so'zni unutib qo'yish xavfi bor. To'g'ri eslasangiz, bu belgi o'zi yo'qoladi.
- **Bilaman** — so'z mustahkam (80% va undan yuqori).
- **Takror vaqti keldi** — so'zni hozir takrorlash eng foydali payt.

Batafsil: [Takror qanday tuziladi](help:takror)`,
  },
  {
    slug: 'takror',
    section: LUGAT,
    title: 'Takror qanday tuziladi',
    order: 2,
    body: `Lug'atim → **Davom etish** — bugungi takror.

## Navbatda nima bor
- **Takror** — unutilishi yaqinlashgan so'zlar. Eng unutilayotgani birinchi keladi.
- **Yangi** — darslaringizdagi hali o'rganilmagan so'zlar, dars tartibida.

## 10 · 20 · Barchasi
- 10 yoki 20 ni tanlasangiz, so'zlarning taxminan 7/10 qismi takror, 3/10 qismi yangi bo'ladi. Takror kam bo'lsa — qolgani yangi so'zlardan.
- Kunlik chegara yo'q: istagancha davom eting.

## Keyingi takror qachon
- So'z eslash ehtimoli 85% ga tushadigan kunga qo'yiladi: oson so'z — uzoqroq, qiyin so'z — tezroq qaytadi. Eng uzoq oraliq — 60 kun.
- Xato topilgan so'z ertaga qaytadi.

Batafsil: [So'z foizi nimani bildiradi](help:lugat-foizi)`,
  },
  {
    slug: 'lugat-bosqichlari',
    section: LUGAT,
    title: 'Tanishuv, Testlash va Coinli sinov',
    order: 3,
    body: `Har darsning lug'ati uch bo'limdan iborat.

## Tanishuv
So'z kartalari: rasm, talaffuz, tarjima, misol. Ko'rilgan so'z «ko'rildi» deb belgilanadi.

## Testlash
Dars so'zlari 10 tadan bo'laklarga bo'lingan. Har bo'lak: eshitib tanlash → harf yig'ish → yozish. Coin berilmaydi, lekin har so'zning kundagi birinchi javobi so'z foiziga yoziladi.

**O'sish nuqtalari** — «Qiyin» belgili so'zlar. To'g'ri topilgach ro'yxatdan chiqadi.

## Coinli sinov
Darsning hamma so'zi vaqt bilan so'raladi. To'g'ri topilgan so'z **mustahkam** bo'ladi va coin beriladi. Batafsil: [«Mustahkam» so'z](help:mustahkam)`,
  },
  {
    slug: 'mustahkam',
    section: LUGAT,
    title: "«Mustahkam» so'z va dars sharti",
    order: 4,
    body: `**Mustahkam** — Coinli sinovda to'g'ri topilgan so'z.

- Darsning lug'at bo'limi **85%** so'zi mustahkam bo'lganda tugallangan hisoblanadi.
- Mustahkam so'z ham vaqti kelganda takrorga qaytadi — unutib qo'ymaslik uchun. Takrorda xato qilsangiz, so'z mustahkamligicha qoladi, lekin foizi tushadi va tezroq qaytadi.
- Coinli sinovda xato topilgan so'z yana «o'rganilmoqda» bo'ladi.

So'z foizi (halqa) va «mustahkam» — ikki xil narsa: foiz — xotira, mustahkam — sinovdan o'tgani.`,
  },
];

const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

export const HELP_ARTICLES_SQL: string[] = [
  `CREATE TABLE IF NOT EXISTS "help_articles" (
     "id" uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
     "created_at" timestamptz NOT NULL DEFAULT now(),
     "updated_at" timestamptz NOT NULL DEFAULT now(),
     "slug" varchar(64) NOT NULL,
     "section" varchar(80) NOT NULL,
     "title" varchar(160) NOT NULL,
     "body" text NOT NULL,
     "order_index" integer NOT NULL DEFAULT 0,
     "published" boolean NOT NULL DEFAULT false,
     "updated_by" uuid NULL
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_help_articles_slug" ON "help_articles" ("slug")`,
  `INSERT INTO "help_articles" ("slug", "section", "title", "body", "order_index", "published")
   SELECT v.* FROM (VALUES ${HELP_SEED.map((a) => `(${q(a.slug)}, ${q(a.section)}, ${q(a.title)}, ${q(a.body)}, ${a.order}, true)`).join(',\n     ')}
   ) AS v(slug, section, title, body, order_index, published)
   WHERE NOT EXISTS (SELECT 1 FROM "help_articles")`,
];
