import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn, CreateDateColumn } from 'typeorm';

/** Videoni «ko'rildi» deb hisoblash chegarasi: haqiqatda ko'rilgan soniyalar / davomiylik (ilova `ListeningVideoView` bilan bir xil) */
export const VIDEO_WATCHED_PERCENT = 85;

/**
 * O'quvchi dars videosini qancha ko'rgani (2026-12-22, Mehriddin: «barcha darsga qo'lla»).
 * O'quvchi + video = bitta qator. `watched_sec` — HAQIQATDA ko'rilgan soniyalar (oldinga sakrash sanalmaydi, ilova sanaydi),
 * faqat o'sadi. `percent` ≥ 85 bo'lganda `completed_at` bir marta yoziladi.
 * O'qiydi: Professor Dino (dars suhbatida «videoni ko'rdingizmi»), teacher (o'quvchi → mavzu sheet'i).
 * Dars balliga va coinga KIRMAYDI.
 */
@Entity({ name: 'lesson_video_views' })
@Index(['userId', 'videoId'], { unique: true })
@Index(['lessonId'])
export class LessonVideoView {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @Column({ type: 'uuid', name: 'video_id' })
  videoId: string;

  @Column({ type: 'uuid', name: 'lesson_id' })
  lessonId: string;

  @Column({ type: 'int', name: 'watched_sec', default: 0 })
  watchedSec: number;

  @Column({ type: 'int', name: 'duration_sec', default: 0 })
  durationSec: number;

  @Column({ type: 'int', name: 'percent', default: 0 })
  percent: number;

  @Column({ type: 'timestamptz', name: 'completed_at', nullable: true })
  completedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt: Date;
}
