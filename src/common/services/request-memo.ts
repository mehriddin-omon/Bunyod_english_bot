import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * SO'ROV ICHIDAGI XOTIRA (2026-11-27, yuklama tuzatishi).
 *
 * Bitta GET so'rov davomida bir xil hisob (masalan `getReachedLessonIds`) bir necha
 * servisdan qayta chaqiriladi — lug'at hub'ida 3 marta, har biri 4 ta baza so'rovi.
 * Shu yerda natija (Promise) so'rov oxirigacha eslab qolinadi.
 *
 * Faqat GET so'rovlarda yoqiladi (`app.service.ts` middleware): yozadigan so'rovda
 * (dars yakunlash va h.k.) yozishdan keyingi hisob eski qiymatni olmasligi uchun.
 * Kontekst bo'lmasa (fon ishi, POST) — `fn` har safar chaqiriladi, xatti-harakat o'zgarmaydi.
 */
const als = new AsyncLocalStorage<Map<string, Promise<unknown>>>();

export function runWithRequestMemo<T>(fn: () => T): T {
  return als.run(new Map(), fn);
}

export function requestMemo<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const store = als.getStore();
  if (!store) return fn();
  const hit = store.get(key);
  if (hit) return hit as Promise<T>;
  const p = fn();
  store.set(key, p);
  p.catch(() => store.delete(key));
  return p;
}
