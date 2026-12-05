import { Column, Entity, ManyToOne, JoinColumn } from 'typeorm';
import { BaseEntity } from './base.entity';
import { Lesson } from './lesson.entity';

export type LessonVideoSource = 'upload' | 'youtube';

/**
 * Video qaysi bo'lim ICHIDA ko'rinadi (2026-11-23). null — eski yozuv (ilova Grammatikaning umumiy videosi deb oladi).
 * Har bo'limda bir NECHTA video bo'lishi mumkin (2026-12-03) — `order_index` bo'yicha tartiblanadi.
 * `pronunciation` (2026-12-03) — darsdagi alohida «Pronunciation» bo'limi: faqat videolar, dars balliga kirmaydi.
 */
export type LessonVideoSection = 'grammar' | 'listening' | 'reading' | 'speaking' | 'writing' | 'pronunciation';
export const LESSON_VIDEO_SECTIONS: readonly LessonVideoSection[] = [
  'grammar',
  'listening',
  'reading',
  'speaking',
  'writing',
  'pronunciation',
];

/** Videodagi bo'lim (vaqt belgisi): `t` — soniya */
export interface LessonVideoChapter {
  t: number;
  label: string;
}

/**
 * Dars ichidagi video material (teacher → «Dars tarkibi» → Video bloki).
 * Boshqa bloklar (reading/listening/quiz) bilan bitta `order_index` ketma-ketligida tartiblanadi.
 * O'quvchiga alohida so'rov orqali beriladi: `GET /lessons/:lessonId/videos`.
 */
@Entity({ name: 'lesson_videos' })
export class LessonVideo extends BaseEntity {
  @Column({ type: 'uuid', name: 'lesson_id' })
  lessonId: string;

  @ManyToOne(() => Lesson, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'lesson_id' })
  lesson: Lesson;

  @Column({ type: 'varchar', name: 'title', default: '' })
  title: string;

  @Column({ type: 'text', name: 'description', nullable: true })
  description: string | null;

  /** upload — serverdagi fayl (`/uploads/videos/...`), youtube — YouTube havolasi */
  @Column({ type: 'varchar', name: 'source', default: 'upload' })
  source: LessonVideoSource;

  /** Yuklangan fayl yo'li yoki YouTube havolasining o'zi */
  @Column({ type: 'varchar', name: 'video_url', nullable: true })
  videoUrl: string | null;

  /** YouTube video ID (faqat source='youtube') — ilova pleyeri shuni ishlatadi */
  @Column({ type: 'varchar', name: 'youtube_id', nullable: true })
  youtubeId: string | null;

  @Column({ type: 'int', name: 'duration_seconds', nullable: true })
  durationSeconds: number | null;

  @Column({ type: 'varchar', name: 'thumbnail_url', nullable: true })
  thumbnailUrl: string | null;

  @Column({ type: 'jsonb', name: 'chapters', nullable: true })
  chapters: LessonVideoChapter[] | null;

  /** Bo'lim: video o'sha bo'limning 1-kartasi bo'lib chiqadi */
  @Column({ type: 'varchar', name: 'section', nullable: true })
  section: LessonVideoSection | null;

  /**
   * Faqat Grammatikada: mashq tushuntirish videosi — mashq kaliti (`lesson4:grammar:ex2`)
   * yoki teacher qolip mashqi (`tpl:<exerciseId>`). O'quvchi uni mashqning (!) oynasida ko'radi.
   * null — bo'limning umumiy videosi.
   */
  @Column({ type: 'varchar', name: 'exercise_key', nullable: true })
  exerciseKey: string | null;

  @Column({ type: 'int', name: 'order_index', default: 0 })
  orderIndex: number;
}
