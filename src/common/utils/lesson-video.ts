import type { LessonVideo, LessonVideoChapter } from 'src/common/core/entitys/lesson-video.entity';

/** YouTube havolasidan video ID: youtu.be/ID, watch?v=ID, shorts/ID, embed/ID, live/ID yoki ID ning o'zi */
export function parseYoutubeId(input: string | null | undefined): string | null {
  const s = (input ?? '').trim();
  if (!s) return null;
  if (/^[\w-]{11}$/.test(s)) return s;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = url.pathname.split('/')[1] ?? null;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = url.searchParams.get('v');
    if (!id) {
      const m = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/);
      id = m?.[1] ?? null;
    }
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

/** Bo'limlar: faqat to'g'ri yozuvlar, vaqt bo'yicha tartiblangan, ko'pi bilan 50 ta */
export function sanitizeChapters(raw: unknown): LessonVideoChapter[] | null {
  if (!Array.isArray(raw)) return null;
  const list = raw
    .map((c) => ({
      t: Math.max(0, Math.floor(Number((c as { t?: unknown })?.t))),
      label: String((c as { label?: unknown })?.label ?? '').trim().slice(0, 120),
    }))
    .filter((c) => Number.isFinite(c.t) && c.label)
    .sort((a, b) => a.t - b.t)
    .slice(0, 50);
  return list.length ? list : null;
}

/** Teacher va o'quvchi API uchun yagona shakl */
export function mapLessonVideo(v: LessonVideo) {
  return {
    title: v.title,
    description: v.description,
    source: v.source,
    videoUrl: v.videoUrl,
    youtubeId: v.youtubeId,
    durationSeconds: v.durationSeconds,
    /** Teacher yuklagan muqova (bo'lmasa null) */
    thumbnailUrl: v.thumbnailUrl,
    /** Ko'rsatiladigan muqova: teacher yuklagani, bo'lmasa YouTube muqovasi */
    posterUrl:
      v.thumbnailUrl ?? (v.source === 'youtube' && v.youtubeId ? `https://i.ytimg.com/vi/${v.youtubeId}/hqdefault.jpg` : null),
    chapters: v.chapters ?? [],
    /** Qaysi bo'lim ichida (null — eski yozuv) */
    section: v.section ?? null,
    /** Grammatika mashqi tushuntirishi bo'lsa — mashq kaliti */
    exerciseKey: v.exerciseKey ?? null,
  };
}
