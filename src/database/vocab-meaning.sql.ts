/**
 * (2026-12-09) BIR MA'NO = BITTA O'QUVCHI STATISTIKASI (Mehriddin qarori).
 *
 * «book = kitob» 1.1 va 1.2 darslarda bo'lsa, bazada ikki nusxa (ikki vocabulary_relation) bor,
 * `user_vocabulary_progress` esa pair_id bo'yicha. Bir ma'noning (so'z|tarjima) barcha nusxalari
 * bir xil natijaga ega:
 *  1. Mavjud natijalar BIR MARTA birlashtiriladi (zaxira jadvali `user_vocabulary_progress_bak_1792800000000`
 *     yo'q bo'lsa — zaxira olinadi va birlashtiriladi; bor bo'lsa — qayta qilinmaydi).
 *  2. Triggerlar: bitta nusxa yangilansa — qolganlari ham; birinchi marta yaratilayotgan nusxa
 *     qardoshining natijasini oladi; darsga yangi nusxa qo'shilsa — natija unga ko'chiriladi.
 *
 * Idempotent: migratsiya (1792800000000) ham, ilova ishga tushganda ham (ensure-vocab-meaning.ts,
 * dev'da migratsiya ishlamaydi — synchronize) shu ro'yxatni ishlatadi.
 */
const FIELDS = [
  'status',
  'attempts',
  'wrong_attempts',
  'next_review_at',
  'srs_step',
  'seen_at',
  'last_reviewed_at',
  'last_attempt_at',
  'growth_cleared',
  // 2026-12-20: FSRS xotira holati (vocab-fsrs.sql.ts) — nusxalar bir xil foiz ko'rsatsin
  'fsrs_stability',
  'fsrs_difficulty',
  'fsrs_last_at',
  'fsrs_last_grade',
];
const COLS = FIELDS.map((f) => `"${f}"`).join(', ');
/** Bir martalik birlashtirish (1792800000000) faqat o'sha paytdagi 9 ta ustunni yozadi */
const MERGE_FIELDS = FIELDS.slice(0, 9);
const MERGE_COLS = MERGE_FIELDS.map((f) => `"${f}"`).join(', ');
const MERGE_EXCLUDED_SET = MERGE_FIELDS.map((f) => `"${f}" = EXCLUDED."${f}"`).join(', ');
const EXCLUDED_SET = FIELDS.map((f) => `"${f}" = EXCLUDED."${f}"`).join(', ');
const DIFFERS = `(${FIELDS.map((f) => `user_vocabulary_progress."${f}"`).join(', ')}) IS DISTINCT FROM (${FIELDS.map((f) => `EXCLUDED."${f}"`).join(', ')})`;

export const VOCAB_MEANING_SQL: string[] = [
  // Triggerlar fsrs_* ustunlariga tayanadi: eski migratsiya yangi bazada (1794100000000 dan OLDIN) ishlasa ham yiqilmasin
  `ALTER TABLE "user_vocabulary_progress"
     ADD COLUMN IF NOT EXISTS "fsrs_stability" double precision NULL,
     ADD COLUMN IF NOT EXISTS "fsrs_difficulty" double precision NULL,
     ADD COLUMN IF NOT EXISTS "fsrs_last_at" timestamptz NULL,
     ADD COLUMN IF NOT EXISTS "fsrs_last_grade" smallint NULL`,
  `CREATE OR REPLACE FUNCTION vocab_norm(t text) RETURNS text LANGUAGE sql IMMUTABLE AS
       $$ SELECT regexp_replace(lower(trim(t)), '\\s+', ' ', 'g') $$`,
  `CREATE INDEX IF NOT EXISTS "IDX_vocab_norm_word" ON "vocabularys" (vocab_norm("word"))`,
  `CREATE INDEX IF NOT EXISTS "IDX_vocab_rel_vocabulary_id" ON "vocabulary_relations" ("vocabulary_id")`,
  `CREATE OR REPLACE FUNCTION vocab_meaning_key(p uuid) RETURNS text LANGUAGE sql STABLE AS
       $$ SELECT vocab_norm(s.word) || '|' || vocab_norm(t.word)
            FROM vocabulary_relations r
            JOIN vocabularys s ON s.id = r.vocabulary_id
            JOIN vocabularys t ON t.id = r.translation_id
           WHERE r.id = p $$`,
  `CREATE OR REPLACE FUNCTION vocab_sibling_pairs(p uuid) RETURNS SETOF uuid LANGUAGE sql STABLE AS
       $$ SELECT r2.id
            FROM vocabulary_relations r
            JOIN vocabularys s ON s.id = r.vocabulary_id
            JOIN vocabularys t ON t.id = r.translation_id
            JOIN vocabularys s2 ON vocab_norm(s2.word) = vocab_norm(s.word) AND s2.lang = s.lang
            JOIN vocabulary_relations r2 ON r2.vocabulary_id = s2.id AND r2.id <> r.id
            JOIN vocabularys t2 ON t2.id = r2.translation_id AND vocab_norm(t2.word) = vocab_norm(t.word)
           WHERE r.id = p $$`,
  // Zaxira + birlashtirish — bir marta (triggerlardan OLDIN)
  `DO $do$ BEGIN
     IF to_regclass('public.user_vocabulary_progress_bak_1792800000000') IS NULL THEN
       CREATE TABLE "user_vocabulary_progress_bak_1792800000000" AS TABLE "user_vocabulary_progress";
       WITH k AS (
           SELECT r.id AS pair_id, s.lang, vocab_norm(s.word) || '|' || vocab_norm(t.word) AS mk
             FROM vocabulary_relations r
             JOIN vocabularys s ON s.id = r.vocabulary_id
             JOIN vocabularys t ON t.id = r.translation_id
         ), multi AS (
           SELECT lang, mk FROM k GROUP BY lang, mk HAVING COUNT(*) > 1
         ), pk AS (
           SELECT u.*, k.lang, k.mk
             FROM user_vocabulary_progress u
             JOIN k ON k.pair_id = u.pair_id
             JOIN multi m ON m.lang = k.lang AND m.mk = k.mk
         ), latest AS (
           SELECT DISTINCT ON (user_id, lang, mk) user_id, lang, mk, srs_step, next_review_at
             FROM pk
            ORDER BY user_id, lang, mk, last_reviewed_at DESC NULLS LAST, updated_at DESC
         ), agg AS (
           SELECT user_id, lang, mk,
                  SUM(attempts)::int AS attempts,
                  SUM(wrong_attempts)::int AS wrong_attempts,
                  MAX(CASE status WHEN 'mastered' THEN 2 WHEN 'learning' THEN 1 ELSE 0 END) AS st,
                  MIN(seen_at) AS seen_at,
                  MAX(last_reviewed_at) AS last_reviewed_at,
                  MAX(last_attempt_at) AS last_attempt_at,
                  bool_or(growth_cleared) AS growth_cleared
             FROM pk GROUP BY user_id, lang, mk
         )
         INSERT INTO user_vocabulary_progress ("user_id", "pair_id", ${MERGE_COLS})
         SELECT a.user_id, k.pair_id,
                CASE a.st WHEN 2 THEN 'mastered' WHEN 1 THEN 'learning' ELSE 'new' END,
                a.attempts, a.wrong_attempts, l.next_review_at, l.srs_step, a.seen_at,
                a.last_reviewed_at, a.last_attempt_at, a.growth_cleared
           FROM agg a
           JOIN latest l ON l.user_id = a.user_id AND l.lang = a.lang AND l.mk = a.mk
           JOIN k ON k.lang = a.lang AND k.mk = a.mk
         ON CONFLICT ("user_id", "pair_id") DO UPDATE SET ${MERGE_EXCLUDED_SET}, "updated_at" = now();
     END IF;
   END $do$`,
  `CREATE OR REPLACE FUNCTION uvp_merge_on_insert() RETURNS trigger LANGUAGE plpgsql AS $$
       DECLARE s user_vocabulary_progress%ROWTYPE;
       BEGIN
         IF pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
         -- ON CONFLICT … DO UPDATE ham avval shu triggerdan o'tadi: yozuv bor bo'lsa — tegilmaydi
         IF EXISTS (SELECT 1 FROM user_vocabulary_progress WHERE user_id = NEW.user_id AND pair_id = NEW.pair_id) THEN
           RETURN NEW;
         END IF;
         SELECT u.* INTO s FROM user_vocabulary_progress u
          WHERE u.user_id = NEW.user_id AND u.pair_id IN (SELECT vocab_sibling_pairs(NEW.pair_id))
          ORDER BY u.updated_at DESC LIMIT 1;
         IF NOT FOUND THEN RETURN NEW; END IF;
         NEW.attempts := s.attempts + COALESCE(NEW.attempts, 0);
         NEW.wrong_attempts := s.wrong_attempts + COALESCE(NEW.wrong_attempts, 0);
         NEW.status := CASE WHEN 'mastered' IN (s.status, NEW.status) THEN 'mastered'
                            WHEN 'learning' IN (s.status, NEW.status) THEN 'learning' ELSE 'new' END;
         -- takror javobi bo'lmasa — SRS holati qardoshdan
         IF NEW.last_reviewed_at IS NULL THEN
           NEW.srs_step := s.srs_step;
           NEW.next_review_at := s.next_review_at;
           NEW.last_reviewed_at := s.last_reviewed_at;
         END IF;
         -- FSRS: qardoshda baholangan holat bo'lsa — o'sha (bir ma'no = bitta xotira)
         IF s.fsrs_last_at IS NOT NULL THEN
           NEW.fsrs_stability := s.fsrs_stability;
           NEW.fsrs_difficulty := s.fsrs_difficulty;
           NEW.fsrs_last_at := s.fsrs_last_at;
           NEW.fsrs_last_grade := s.fsrs_last_grade;
           NEW.srs_step := s.srs_step;
           NEW.next_review_at := s.next_review_at;
         END IF;
         NEW.seen_at := LEAST(s.seen_at, NEW.seen_at);
         NEW.last_attempt_at := GREATEST(s.last_attempt_at, NEW.last_attempt_at);
         NEW.growth_cleared := COALESCE(s.growth_cleared, false) OR COALESCE(NEW.growth_cleared, false);
         RETURN NEW;
       END $$`,
  `CREATE OR REPLACE FUNCTION uvp_sync_siblings() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         IF pg_trigger_depth() > 1 THEN RETURN NULL; END IF;
         INSERT INTO user_vocabulary_progress ("user_id", "pair_id", ${COLS})
         SELECT NEW.user_id, sp.id, ${FIELDS.map((f) => `NEW."${f}"`).join(', ')}
           FROM vocab_sibling_pairs(NEW.pair_id) AS sp(id)
         ON CONFLICT ("user_id", "pair_id") DO UPDATE SET ${EXCLUDED_SET}, "updated_at" = now()
          WHERE ${DIFFERS};
         RETURN NULL;
       END $$`,
  `CREATE OR REPLACE FUNCTION vocab_rel_copy_progress() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         INSERT INTO user_vocabulary_progress ("user_id", "pair_id", ${COLS})
         SELECT DISTINCT ON (u.user_id) u.user_id, NEW.id, ${FIELDS.map((f) => `u."${f}"`).join(', ')}
           FROM user_vocabulary_progress u
          WHERE u.pair_id IN (SELECT vocab_sibling_pairs(NEW.id))
          ORDER BY u.user_id, u.updated_at DESC
         ON CONFLICT ("user_id", "pair_id") DO NOTHING;
         RETURN NULL;
       END $$`,
  `DROP TRIGGER IF EXISTS "trg_uvp_merge_on_insert" ON "user_vocabulary_progress"`,
  `CREATE TRIGGER "trg_uvp_merge_on_insert" BEFORE INSERT ON "user_vocabulary_progress"
       FOR EACH ROW EXECUTE FUNCTION uvp_merge_on_insert()`,
  `DROP TRIGGER IF EXISTS "trg_uvp_sync_siblings" ON "user_vocabulary_progress"`,
  `CREATE TRIGGER "trg_uvp_sync_siblings" AFTER INSERT OR UPDATE OF ${COLS} ON "user_vocabulary_progress"
       FOR EACH ROW EXECUTE FUNCTION uvp_sync_siblings()`,
  `DROP TRIGGER IF EXISTS "trg_vocab_rel_copy_progress" ON "vocabulary_relations"`,
  `CREATE TRIGGER "trg_vocab_rel_copy_progress" AFTER INSERT ON "vocabulary_relations"
       FOR EACH ROW EXECUTE FUNCTION vocab_rel_copy_progress()`,
];
