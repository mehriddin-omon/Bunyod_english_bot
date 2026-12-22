/**
 * Lug'at o'qish oqimi qoidalari (bo'lak, takror, o'sish nuqtalari).
 * Alohida faylda (2026-12-09): vocabulary.service ham shuni ishlatadi — learn service'dan import qilsa
 * comments.service → vocabulary.service → learn.service → comments.service aylanasi hosil bo'lib,
 * Nest bog'liqlikni topa olmaydi.
 */
export const LEARN_RULES = {
  chunkSize: 10,
  /** shundan kam qoldiq oldingi bo'lakka qo'shiladi */
  chunkMinTail: 5,
  // (2026-12-20) growthMinWrong / reviewDailyMax / reviewNewMax olib tashlandi: «Qiyin» va takror navbati
  // endi FSRS qoidasi bo'yicha (memory/vocab-memory.ts), kunlik chegara yo'q (Mehriddin qarori).
  /** Lenta ichida tez tekshiruv har shuncha kartadan keyin (ilova uchun) */
  quickCheckEvery: 6,
  /** O'zbekiston vaqti (UTC+5) — "bugun" chegarasi */
  tzOffsetMin: 300,
} as const;
