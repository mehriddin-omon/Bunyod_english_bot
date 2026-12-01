import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * (2026-11-28) Teacher qolip mashqlari urinishlari — `template_attempts`
 * (entity: template-attempt.entity.ts). Har «Tekshirish» = bitta qator: teacher panel
 * necha marta ishlangani va har urinish natijasini ko'radi. Eski javoblar uchun tarix yo'q —
 * ular teacher panelda «1 urinish» bo'lib ko'rinadi (student_answers dan).
 */
export class AddTemplateAttempts1791800000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "template_attempts" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "user_id" uuid NOT NULL,
        "lesson_id" uuid NOT NULL,
        "block_type" character varying(20) NOT NULL,
        "block_id" uuid NOT NULL,
        "exercise_id" uuid NOT NULL,
        "attempt_number" integer NOT NULL,
        "correct_count" integer NOT NULL,
        "total_count" integer NOT NULL,
        "percent" integer NOT NULL,
        "answered_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_template_attempts_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_template_attempts_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_template_attempts_lesson" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_template_attempts_exercise" FOREIGN KEY ("exercise_id") REFERENCES "exercises"("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_template_attempts_user_lesson" ON "template_attempts" ("user_id", "lesson_id")`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_template_attempts_user_exercise" ON "template_attempts" ("user_id", "exercise_id")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "template_attempts"`);
  }
}
