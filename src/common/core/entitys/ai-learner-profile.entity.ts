import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** Bitta AI darsning qisqa izi (har dars bitta, oxirgi 60 tasi saqlanadi) */
export interface AiProfileLesson {
  lessonId: string;
  title: string;
  /** Metodika kartasidagi mavzu (kartasiz darsda — bo'sh) */
  topic: string;
  /** Asosiy formula */
  formula: string;
  /** Qoida / doska qadamlari: to'g'ri bajarilgani / jami */
  rule: [number, number] | null;
  board: [number, number] | null;
  /** Zaif joylar — yakuniy bahoda Dino yozadi (o'zbekcha, 1–3 ta) */
  weak: string[];
  learned: number;
  missed: number;
  /** Mavzuni o'zlashtirish foizi (0–100, `masteryPct`): qoida, doska, so'zlar va yakuniy baho o'rtachasi. Eski yozuvlarda yo'q */
  pct?: number | null;
  at: string;
}

/**
 * Professor Dino «daftari» (2026-12-22, Mehriddin ruxsati): har o'quvchiga BITTA qator. Faqat AI'ga tegishli, boshqa joyda yo'q
 * ma'lumot — so'z bilish holati `user_vocabulary_progress` da qoladi, daraja `ai_user_settings.level` da.
 * Faqat server yozadi: suhbat yakunida (`AiService.end`) dars izi; o'qiladi — suhbat boshida bitta qator.
 */
@Entity({ name: 'ai_learner_profile' })
export class AiLearnerProfile {
  @PrimaryColumn({ type: 'uuid', name: 'user_id' })
  userId: string;

  /** AI darslari (yangisi boshida, ≤ 60) */
  @Column({ type: 'jsonb', name: 'lessons', default: () => `'[]'::jsonb` })
  lessons: AiProfileLesson[];

  /** O'quvchining Dino'ga aytgan tuzatishlari: so'z → 'known' | 'uz' (≤ 300). Tilni aralashtirish bilan yoziladi. */
  @Column({ type: 'jsonb', name: 'overrides', default: () => `'{}'::jsonb` })
  overrides: Record<string, 'known' | 'uz'>;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt: Date;
}
