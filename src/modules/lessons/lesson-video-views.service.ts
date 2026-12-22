import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { VIDEO_WATCHED_PERCENT } from 'src/common/core/entitys/lesson-video-view.entity';

export interface VideoViewRow {
  videoId: string;
  title: string;
  section: string | null;
  percent: number;
  watched: boolean;
  completedAt: string | null;
  updatedAt: string | null;
}

/**
 * Dars videosini ko'rish (2026-12-22). Ilova haqiqatda ko'rilgan soniyalarni sanaydi va
 * `POST /lessons/:lessonId/videos/:videoId/progress` bilan yuboradi; server faqat o'sib boradigan qiymatni saqlaydi.
 */
@Injectable()
export class LessonVideoViewsService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async saveProgress(userId: string, lessonId: string, videoId: string, watchedRaw: unknown, durationRaw: unknown) {
    const watched = Math.max(0, Math.round(Number(watchedRaw) || 0));
    const durationIn = Math.max(0, Math.round(Number(durationRaw) || 0));
    if (watched > 6 * 3600 || durationIn > 6 * 3600) throw new BadRequestException("Video davomiyligi noto'g'ri");
    const [v] = await this.ds.query(`SELECT id, duration_seconds FROM lesson_videos WHERE id = $1 AND lesson_id = $2`, [
      videoId,
      lessonId,
    ]);
    if (!v) throw new NotFoundException('Video topilmadi');
    // Davomiylik: ilova o'lchagani (pleyerdan), bo'lmasa teacher yozgani
    const duration = durationIn || Number(v.duration_seconds) || 0;
    const [row] = await this.ds.query(
      `INSERT INTO lesson_video_views (user_id, video_id, lesson_id, watched_sec, duration_sec, percent, completed_at)
       VALUES ($1, $2, $3, $4, $5, LEAST(100, CASE WHEN $5 > 0 THEN ($4 * 100 / $5) ELSE 0 END),
               CASE WHEN $5 > 0 AND $4 * 100 / $5 >= ${VIDEO_WATCHED_PERCENT} THEN now() END)
       ON CONFLICT (user_id, video_id) DO UPDATE SET
         watched_sec = GREATEST(lesson_video_views.watched_sec, EXCLUDED.watched_sec),
         duration_sec = GREATEST(lesson_video_views.duration_sec, EXCLUDED.duration_sec),
         percent = GREATEST(lesson_video_views.percent, EXCLUDED.percent),
         completed_at = COALESCE(lesson_video_views.completed_at, EXCLUDED.completed_at),
         updated_at = now()
       RETURNING percent, completed_at`,
      [userId, videoId, lessonId, watched, duration],
    );
    return { percent: Number(row.percent), watched: !!row.completed_at, threshold: VIDEO_WATCHED_PERCENT };
  }

  /** Darsdagi hamma videolar va o'quvchining ko'rgan foizi (ko'rmagani — 0). Bitta so'rov. */
  forLesson(userId: string, lessonId: string): Promise<VideoViewRow[]> {
    return loadVideoViews(this.ds, userId, lessonId);
  }
}

/** Darsdagi videolar + o'quvchining ko'rgan foizi — o'quvchi endpointi va teacher monitoringi uchun YAGONA so'rov */
export async function loadVideoViews(ds: DataSource, userId: string, lessonId: string): Promise<VideoViewRow[]> {
  const rows = await ds.query(
    `SELECT v.id, v.title, v.section, COALESCE(w.percent, 0) AS percent, w.completed_at, w.updated_at
       FROM lesson_videos v
       LEFT JOIN lesson_video_views w ON w.video_id = v.id AND w.user_id = $1
      WHERE v.lesson_id = $2 AND (v.video_url IS NOT NULL OR v.youtube_id IS NOT NULL)
      ORDER BY v.order_index ASC, v.created_at ASC`,
    [userId, lessonId],
  );
  return rows.map((r: any) => ({
    videoId: r.id,
    title: r.title ?? '',
    section: r.section ?? null,
    percent: Number(r.percent),
    watched: !!r.completed_at,
    completedAt: r.completed_at ?? null,
    updatedAt: r.updated_at ?? null,
  }));
}
