import { EntityManager } from 'typeorm';
import type { VocabCollocation } from 'src/common/core/entitys/vocabulary-relation.entity';

/**
 * Lug'at ma'nosining yordamchilari (2026-12-09): kalitlar, kollokatsiya, to'plam nomlari.
 * Excel importi, teacher tahriri, Lug'at markazi va ilova API shu yerdan foydalanadi.
 */

const MAX_COLLOCATIONS = 12;

/** So'z kaliti: kichik harf, ortiqcha bo'shliqlarsiz (izohlar `word_key`i ham shu) */
export const commentKey = (s: string): string =>
  s.trim().toLowerCase().replace(/\s+/g, ' ');

/** MA'NO kaliti: `so'z|tarjima` — bog'lanishlar (`vocabulary_meaning_links`) shu bilan saqlanadi */
export const meaningKey = (word: string, translation: string): string =>
  `${commentKey(word)}|${commentKey(translation)}`;

/** SQL dagi `meaningKey` — `src`/`trg` aliaslari uchun */
export const MEANING_KEY_SQL = (src = 'src', trg = 'trg') =>
  `regexp_replace(lower(trim(${src}.word)), '\\s+', ' ', 'g') || '|' || regexp_replace(lower(trim(${trg}.word)), '\\s+', ' ', 'g')`;

export function cleanCollocations(
  list: { en?: string; uz?: string | null }[] | null | undefined,
): VocabCollocation[] {
  const seen = new Set<string>();
  const out: VocabCollocation[] = [];
  for (const c of list ?? []) {
    const en = String(c?.en ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    const k = en.toLowerCase();
    if (!en || seen.has(k)) continue;
    seen.add(k);
    const uz = String(c?.uz ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160);
    out.push({ en, uz: uz || null });
    if (out.length >= MAX_COLLOCATIONS) break;
  }
  return out;
}

export const normCategoryName = (s: string) =>
  s.replace(/\s+/g, ' ').trim().slice(0, 80);

/**
 * To'plam nomlari → id. Yo'q nomlar yaratiladi (oxiriga qo'shiladi). Kalit — lower(name).
 * Bir vaqtdagi ikki import bir nomni yaratsa: noyob indeks + ON CONFLICT DO NOTHING, keyin qayta o'qiladi.
 */
export async function findOrCreateCategories(
  m: EntityManager,
  names: string[],
): Promise<Map<string, string>> {
  const wanted = [
    ...new Map(
      names
        .map(normCategoryName)
        .filter(Boolean)
        .map((n) => [n.toLowerCase(), n]),
    ).values(),
  ];
  const map = new Map<string, string>();
  if (!wanted.length) return map;
  const read = async () => {
    const rows: { id: string; name: string }[] = await m.query(
      `SELECT id, name FROM vocabulary_categories WHERE lower(name) = ANY($1::text[])`,
      [wanted.map((n) => n.toLowerCase())],
    );
    for (const r of rows) map.set(r.name.toLowerCase(), r.id);
  };
  await read();
  const missing = wanted.filter((n) => !map.has(n.toLowerCase()));
  if (missing.length) {
    const [{ max }] = await m.query(
      `SELECT COALESCE(MAX(order_index), -1)::int AS max FROM vocabulary_categories`,
    );
    for (let i = 0; i < missing.length; i++) {
      await m.query(
        `INSERT INTO vocabulary_categories (name, order_index) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [missing[i], Number(max) + 1 + i],
      );
    }
    await read();
  }
  return map;
}

/**
 * O'quvchining shu holatdagi so'zlari soni — MA'NO bo'yicha (2026-12-09): «book = kitob» 1.1 va 1.2
 * darslarda bo'lsa ham 1 ta. Natija nusxalarda bir xil (migratsiya 1792800000000 triggerlari).
 */
export async function countVocabMeanings(
  m: { query: (sql: string, params?: unknown[]) => Promise<any> },
  userId: string,
  statuses: string[],
): Promise<number> {
  const [row] = await m.query(
    `SELECT COUNT(DISTINCT vocab_meaning_key(pair_id))::int AS n
       FROM user_vocabulary_progress WHERE user_id = $1 AND status = ANY($2::varchar[])`,
    [userId, statuses],
  );
  return Number(row?.n ?? 0);
}
