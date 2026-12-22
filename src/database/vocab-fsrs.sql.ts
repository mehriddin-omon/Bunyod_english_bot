import { fsrs, GRADE_GOOD } from '../modules/vocabulary/memory/fsrs';
import { MEMORY_RULES } from '../modules/vocabulary/memory/vocab-memory';

/**
 * (2026-12-20) LUG'AT XOTIRASI — FSRS-6 (Mehriddin qarori). Qoidalar: modules/vocabulary/memory/vocab-memory.ts.
 *
 *  1. Ustunlar: user_vocabulary_progress.fsrs_*, vocabulary_practice_logs.user_id/created_at/graded,
 *     vocabulary_relations.recall_attempts/recall_wrong (dev'da synchronize ham qo'shadi — IF NOT EXISTS).
 *  2. SQL funksiyalari — TS qoidasining AYNAN nusxasi, koeffitsiyentlar TS dan qo'yiladi (bitta manba):
 *       vocab_recall(s, last_at, at)                → hozirgi eslash ehtimoli R (0–1), baholanmagan — NULL
 *       vocab_interval_days(s)                      → keyingi takror oralig'i (1–60 kun)
 *       vocab_mem_hard(s, last_at, last_grade, at)  → «Qiyin»: oxirgi baho xato yoki R < 0.7
 *  3. Bir martalik TIKLASH (zaxira `user_vocabulary_progress_bak_1794100000000` yo'q bo'lsa): eski javoblar
 *     logida o'quvchi va vaqt yo'q, shuning uchun holat jamlangan hisoblagichlardan taxminiy tiklanadi
 *     (loyiha hujjati, 6-bo'lim). Muddati o'tgan takrorlar har o'quvchida 7 kunga yoyiladi (eng past R — bugun).
 *
 * Idempotent: migratsiya (1794100000000) ham, ilova ishga tushganda ham (ensure-vocab-fsrs.ts) bajaradi.
 * `vocab-meaning.sql.ts` dan KEYIN (triggerlar fsrs ustunlarini ham qardoshlarga ko'chiradi).
 */
const DECAY = fsrs.decay;
const FACTOR = fsrs.factor;
const RET_TERM = Math.pow(MEMORY_RULES.retention, 1 / DECAY) - 1;
const D_GOOD = fsrs.initDifficulty(GRADE_GOOD);
const HARD_R = MEMORY_RULES.hardRecallBelow;
const MAX_DAYS = MEMORY_RULES.maxIntervalDays;

export const VOCAB_FSRS_SQL: string[] = [
  `ALTER TABLE "user_vocabulary_progress"
     ADD COLUMN IF NOT EXISTS "fsrs_stability" double precision NULL,
     ADD COLUMN IF NOT EXISTS "fsrs_difficulty" double precision NULL,
     ADD COLUMN IF NOT EXISTS "fsrs_last_at" timestamptz NULL,
     ADD COLUMN IF NOT EXISTS "fsrs_last_grade" smallint NULL`,
  `ALTER TABLE "vocabulary_practice_logs"
     ADD COLUMN IF NOT EXISTS "user_id" uuid NULL,
     ADD COLUMN IF NOT EXISTS "created_at" timestamptz NULL DEFAULT now(),
     ADD COLUMN IF NOT EXISTS "graded" boolean NULL`,
  `ALTER TABLE "vocabulary_relations"
     ADD COLUMN IF NOT EXISTS "recall_attempts" integer NOT NULL DEFAULT 0,
     ADD COLUMN IF NOT EXISTS "recall_wrong" integer NOT NULL DEFAULT 0`,

  `CREATE OR REPLACE FUNCTION vocab_recall(s double precision, last_at timestamptz, at timestamptz)
     RETURNS double precision LANGUAGE sql IMMUTABLE AS
     $$ SELECT CASE WHEN s IS NULL OR last_at IS NULL OR s <= 0 THEN NULL
                    ELSE power(1 + ${FACTOR} * GREATEST(0, EXTRACT(EPOCH FROM (at - last_at)) / 86400.0) / s, ${DECAY})
               END $$`,
  `CREATE OR REPLACE FUNCTION vocab_interval_days(s double precision)
     RETURNS integer LANGUAGE sql IMMUTABLE AS
     $$ SELECT LEAST(${MAX_DAYS}, GREATEST(1, round(s / ${FACTOR} * ${RET_TERM})::int)) $$`,
  `CREATE OR REPLACE FUNCTION vocab_mem_hard(s double precision, last_at timestamptz, last_grade smallint, at timestamptz)
     RETURNS boolean LANGUAGE sql IMMUTABLE AS
     $$ SELECT s IS NOT NULL AND last_at IS NOT NULL
               AND (last_grade = 1 OR vocab_recall(s, last_at, at) < ${HARD_R}) $$`,

  // Bir martalik tiklash (zaxira bilan). Sibling trigger o'chirib turiladi: nusxalar 1792800000000 dan beri
  // bir xil maydonlarga ega, demak bir xil natija oladi — har qator uchun trigger kerak emas.
  `DO $do$ BEGIN
     IF to_regclass('public.user_vocabulary_progress_bak_1794100000000') IS NULL THEN
       CREATE TABLE "user_vocabulary_progress_bak_1794100000000" AS TABLE "user_vocabulary_progress";
       IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_uvp_sync_siblings') THEN
         ALTER TABLE "user_vocabulary_progress" DISABLE TRIGGER "trg_uvp_sync_siblings";
       END IF;
       WITH base AS (
           SELECT id, user_id, status, wrong_attempts, srs_step, next_review_at,
                  (CASE LEAST(GREATEST(srs_step, 0), 4) WHEN 0 THEN 1 WHEN 1 THEN 3 WHEN 2 THEN 7 WHEN 3 THEN 30 ELSE ${MAX_DAYS} END)::float8
                    * (0.5 + 0.5 * CASE WHEN attempts > 0 THEN (attempts - wrong_attempts)::float8 / attempts ELSE 1 END) AS s0,
                  CASE WHEN attempts > 0 THEN wrong_attempts::float8 / attempts ELSE 0 END AS err,
                  COALESCE(last_attempt_at, last_reviewed_at, updated_at, now()) AS last_at
             FROM user_vocabulary_progress
            WHERE fsrs_stability IS NULL AND (attempts > 0 OR status <> 'new')
         ), calc AS (
           SELECT id, user_id, last_at,
                  CASE WHEN status = 'mastered' THEN GREATEST(s0, 7) ELSE s0 END AS s,
                  LEAST(10, GREATEST(1, ${D_GOOD} + (10 - ${D_GOOD}) * err)) AS d,
                  CASE WHEN srs_step = 0 AND wrong_attempts > 0 THEN 1 ELSE 3 END AS g,
                  next_review_at
             FROM base
         ), tgt AS (
           SELECT c.*, COALESCE(next_review_at, last_at + vocab_interval_days(s) * interval '1 day') AS target
             FROM calc c
         ), spread AS (
           SELECT t.*,
                  CASE WHEN t.target <= now() THEN
                    row_number() OVER (PARTITION BY t.user_id, (t.target <= now()) ORDER BY vocab_recall(t.s, t.last_at, now()) ASC, t.id)
                  END AS rn,
                  count(*) FILTER (WHERE t.target <= now()) OVER (PARTITION BY t.user_id) AS overdue_n
             FROM tgt t
         )
       UPDATE user_vocabulary_progress u
          SET fsrs_stability = sp.s,
              fsrs_difficulty = sp.d,
              fsrs_last_at = sp.last_at,
              fsrs_last_grade = sp.g,
              srs_step = CASE WHEN sp.s < 2 THEN 0 WHEN sp.s < 5 THEN 1 WHEN sp.s < 14 THEN 2 WHEN sp.s < 45 THEN 3 ELSE 4 END,
              next_review_at = CASE
                WHEN sp.rn IS NOT NULL THEN now() + floor((sp.rn - 1) * 7.0 / GREATEST(sp.overdue_n, 1)) * interval '1 day'
                ELSE LEAST(sp.target, now() + interval '${MAX_DAYS} days')
              END
         FROM spread sp
        WHERE u.id = sp.id;
       IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_uvp_sync_siblings') THEN
         ALTER TABLE "user_vocabulary_progress" ENABLE TRIGGER "trg_uvp_sync_siblings";
       END IF;
     END IF;
   END $do$`,
];
