import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { Lesson } from 'src/common/core/entitys/lesson.entity';
import { Unit } from 'src/common/core/entitys/unit.entity';
import { GrammarContent } from 'src/common/core/entitys/grammar-content.entity';
import { ReadingContent } from 'src/common/core/entitys/reading-content.entity';
import { ListeningContent } from 'src/common/core/entitys/listening-content.entity';
import { QuizContent } from 'src/common/core/entitys/quiz-content.entity';
import { LessonVideo } from 'src/common/core/entitys/lesson-video.entity';
import { LessonSpeakingTask } from 'src/common/core/entitys/lesson-speaking-task.entity';
import { LessonWritingTask } from 'src/common/core/entitys/lesson-writing-task.entity';
import { CreateLessonDto } from './dto/create-lesson.dto';
import { UpdateLessonDto } from './dto/update-lesson.dto';
import { LessonStatus, Role } from 'src/common/utils/enum';

@Injectable()
export class TeacherLessonsService {
  constructor(
    @InjectRepository(Lesson)
    private readonly lessonRepo: Repository<Lesson>,

    @InjectRepository(Unit)
    private readonly unitRepo: Repository<Unit>,

    @InjectRepository(GrammarContent)
    private readonly grammarRepo: Repository<GrammarContent>,

    @InjectRepository(ReadingContent)
    private readonly readingRepo: Repository<ReadingContent>,

    @InjectRepository(ListeningContent)
    private readonly listeningRepo: Repository<ListeningContent>,

    @InjectRepository(QuizContent)
    private readonly quizRepo: Repository<QuizContent>,

    @InjectRepository(LessonVideo)
    private readonly videoRepo: Repository<LessonVideo>,

    @InjectRepository(LessonSpeakingTask)
    private readonly speakingRepo: Repository<LessonSpeakingTask>,

    @InjectRepository(LessonWritingTask)
    private readonly writingRepo: Repository<LessonWritingTask>,
  ) {}

  async verifyLesson(lessonId: string): Promise<Lesson> {
    const lesson = await this.lessonRepo.findOne({ where: { id: lessonId } });
    if (!lesson) throw new NotFoundException('Dars topilmadi');
    return lesson;
  }

  private async getBlockInfo(lessonIds: string[]): Promise<Map<string, { types: string[]; count: number }>> {
    if (!lessonIds.length) return new Map();
    const [grammar, reading, listening, quiz, videos, speakings, writings] = await Promise.all([
      this.grammarRepo.find({ where: { lessonId: In(lessonIds) } }),
      this.readingRepo.find({ where: { lessonId: In(lessonIds) } }),
      this.listeningRepo.find({ where: { lessonId: In(lessonIds) } }),
      this.quizRepo.find({ where: { lessonId: In(lessonIds) } }),
      this.videoRepo.find({ where: { lessonId: In(lessonIds) }, select: { id: true, lessonId: true } }),
      this.speakingRepo.find({ where: { lessonId: In(lessonIds) }, select: { id: true, lessonId: true } }),
      this.writingRepo.find({ where: { lessonId: In(lessonIds) }, select: { id: true, lessonId: true } }),
    ]);
    const map = new Map<string, { types: Set<string>; count: number }>();
    const init = (id: string) => { if (!map.has(id)) map.set(id, { types: new Set(), count: 0 }); };
    grammar.forEach((g) => { init(g.lessonId); const e = map.get(g.lessonId)!; e.types.add('grammar'); e.count++; });
    reading.forEach((r) => { init(r.lessonId); const e = map.get(r.lessonId)!; e.types.add('reading'); e.count++; });
    listening.forEach((l) => { init(l.lessonId); const e = map.get(l.lessonId)!; e.types.add('listening'); e.count++; });
    quiz.forEach((q) => { init(q.lessonId); const e = map.get(q.lessonId)!; e.types.add('quiz'); e.count++; });
    videos.forEach((v) => { init(v.lessonId); const e = map.get(v.lessonId)!; e.types.add('video'); e.count++; });
    speakings.forEach((s) => { init(s.lessonId); const e = map.get(s.lessonId)!; e.types.add('speaking'); e.count++; });
    writings.forEach((w) => { init(w.lessonId); const e = map.get(w.lessonId)!; e.types.add('writing'); e.count++; });
    const result = new Map<string, { types: string[]; count: number }>();
    map.forEach((v, k) => result.set(k, { types: [...v.types], count: v.count }));
    return result;
  }

  private formatLesson(lesson: Lesson, types: string[] = [], count = 0) {
    return {
      id: lesson.id,
      title: lesson.lessonName,
      lessonCode: lesson.unit?.number != null ? `${lesson.unit.number}.${lesson.orderIndex}` : null,
      orderIndex: lesson.orderIndex,
      unitNumber: lesson.unit?.number ?? null,
      cefrLevel: lesson.cefrLevel ?? null,
      estimatedMinutes: lesson.estimatedMinutes,
      status: lesson.status,
      blocksCount: count,
      blockTypes: types,
      createdAt: lesson.createdAt,
      updatedAt: lesson.updatedAt,
    };
  }

  /**
   * «Mening darslarim» ro'yxati: har dars tarkibi (sonlar) va o'quvchilar (boshlagan / yakunlagan).
   * Bitta GROUP BY so'rovlar — dars bo'yicha alohida so'rov yo'q. O'quvchilar — getLessonStats bilan bir xil doira.
   */
  private async getListCounts(lessonIds: string[], viewer?: { sub: string; role: string }) {
    const out = new Map<string, Record<string, number>>();
    if (!lessonIds.length) return out;
    const isAdmin = !viewer || viewer.role === Role.admin || viewer.role === Role.superAdmin;
    const q = (sql: string, params: unknown[] = [lessonIds]) =>
      this.lessonRepo.manager.query<{ lesson_id: string; n: number; m?: number }[]>(sql, params);
    const [grammarEx, quizEx, reading, listening, writing, speaking, video, vocab, students] = await Promise.all([
      q(`SELECT g.lesson_id, count(e.id)::int AS n FROM grammar_contents g
           JOIN exercises e ON e.owner_block_id = g.id WHERE g.lesson_id = ANY($1) GROUP BY 1`),
      q(`SELECT c.lesson_id, count(e.id)::int AS n FROM quiz_contents c
           JOIN exercises e ON e.owner_block_id = c.id WHERE c.lesson_id = ANY($1) GROUP BY 1`),
      q(`SELECT lesson_id, count(*)::int AS n FROM reading_contents WHERE lesson_id = ANY($1) GROUP BY 1`),
      q(`SELECT lesson_id, count(*)::int AS n FROM listening_contents WHERE lesson_id = ANY($1) GROUP BY 1`),
      q(`SELECT lesson_id, sum(jsonb_array_length(COALESCE(items, '[]'::jsonb)))::int AS n
           FROM lesson_writing_tasks WHERE lesson_id = ANY($1) GROUP BY 1`),
      q(`SELECT lesson_id, count(*)::int AS n FROM lesson_speaking_tasks WHERE lesson_id = ANY($1) GROUP BY 1`),
      q(`SELECT lesson_id, count(*)::int AS n FROM lesson_videos
           WHERE lesson_id = ANY($1) AND (video_url IS NOT NULL OR youtube_id IS NOT NULL) GROUP BY 1`),
      q(`SELECT v.lesson_id, count(*)::int AS n FROM vocabularys v JOIN lessons l ON l.id = v.lesson_id
           WHERE v.lesson_id = ANY($1) AND v.lang = 'en' AND v.set_no = COALESCE(l.vocab_set_no, 1) GROUP BY 1`),
      q(
        `SELECT lp.lesson_id, count(*) FILTER (WHERE lp.status <> 'not_started')::int AS n,
                count(*) FILTER (WHERE lp.status = 'completed')::int AS m
           FROM lesson_progress lp JOIN users u ON u.id = lp.user_id
          WHERE lp.lesson_id = ANY($1) AND u.role = 'student' AND u.is_guest = false
            AND ($2::boolean OR EXISTS (SELECT 1 FROM group_members gm JOIN groups g ON g.id = gm.group_id
                                         WHERE gm.user_id = u.id AND g.teacher_id = $3))
          GROUP BY 1`,
        [lessonIds, isAdmin, viewer?.sub ?? null],
      ),
    ]);
    const put = (rows: { lesson_id: string; n: number; m?: number }[], key: string, key2?: string) =>
      rows.forEach((r) => {
        const e = out.get(r.lesson_id) ?? {};
        e[key] = Number(r.n) || 0;
        if (key2) e[key2] = Number(r.m) || 0;
        out.set(r.lesson_id, e);
      });
    put(grammarEx, 'grammar');
    put(quizEx, 'quiz');
    put(reading, 'reading');
    put(listening, 'listening');
    put(writing, 'writing');
    put(speaking, 'speaking');
    put(video, 'video');
    put(vocab, 'vocabulary');
    put(students, 'started', 'completed');
    return out;
  }

  async getLessons(query: any, viewer?: { sub: string; role: string }) {
    const { status, unitNumber, search, page = 1, limit = 50 } = query;
    const skip = (Number(page) - 1) * Number(limit);

    const qb = this.lessonRepo
      .createQueryBuilder('l')
      .leftJoinAndSelect('l.unit',  'unit')
      .orderBy('unit.number',  'ASC')
      .addOrderBy('l.orderIndex', 'ASC');

    if (status)     qb.andWhere('l.status = :status', { status });
    if (search)     qb.andWhere('l.lesson_name ILIKE :search', { search: `%${search}%` });
    if (unitNumber) qb.andWhere('unit.number = :unitNumber', { unitNumber: Number(unitNumber) });

    qb.skip(skip).take(Number(limit));

    const [lessons, total] = await qb.getManyAndCount();

    const allLessons = await this.lessonRepo.find();
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const stats = {
      total: allLessons.length,
      published: allLessons.filter((l) => l.status === LessonStatus.published).length,
      draft: allLessons.filter((l) => l.status === LessonStatus.draft).length,
      scheduled: 0,
      createdThisMonth: allLessons.filter((l) => new Date(l.createdAt) >= startOfMonth).length,
    };

    const [blockInfoMap, countsMap] = await Promise.all([
      this.getBlockInfo(lessons.map((l) => l.id)),
      this.getListCounts(lessons.map((l) => l.id), viewer),
    ]);

    const data = lessons.map((lesson) => {
      const info = blockInfoMap.get(lesson.id) ?? { types: [], count: 0 };
      return {
        id: lesson.id,
        title: lesson.lessonName,
        lessonCode: lesson.unit?.number != null ? `${lesson.unit.number}.${lesson.orderIndex}` : null,
        orderIndex: lesson.orderIndex,
        unitNumber: lesson.unit?.number ?? null,
        cefrLevel: lesson.cefrLevel ?? null,
        status: lesson.status,
        blocksCount: info.count,
        blockTypes: info.types,
        studentsCompleted: countsMap.get(lesson.id)?.completed ?? 0,
        totalStudents: countsMap.get(lesson.id)?.started ?? 0,
        counts: {
          grammar: countsMap.get(lesson.id)?.grammar ?? 0,
          reading: countsMap.get(lesson.id)?.reading ?? 0,
          listening: countsMap.get(lesson.id)?.listening ?? 0,
          writing: countsMap.get(lesson.id)?.writing ?? 0,
          speaking: countsMap.get(lesson.id)?.speaking ?? 0,
          quiz: countsMap.get(lesson.id)?.quiz ?? 0,
          video: countsMap.get(lesson.id)?.video ?? 0,
          vocabulary: countsMap.get(lesson.id)?.vocabulary ?? 0,
        },
        createdAt: lesson.createdAt,
        updatedAt: lesson.updatedAt,
      };
    });

    return {
      stats,
      data,
      meta: { total, page: Number(page), limit: Number(limit), totalPages: Math.ceil(total / Number(limit)) },
    };
  }

  /**
   * GET /teacher/lessons/overview — «Mening darslarim» Bento kartalari:
   * oxirgi tahrirlangan qoralama (bloklari bilan), bo'limlar xaritasi va o'quvchilar qiynalgan darslar.
   * Qiynalgan darslar: kamida 3 o'quvchi balli bor, o'rtacha `lesson_progress.score` eng pasti.
   * Teacher — faqat o'z guruhlaridagi o'quvchilar, admin — hamma (mehmonlarsiz).
   */
  async getOverview(viewer: { sub: string; role: string }) {
    const isAdmin = viewer.role === Role.admin || viewer.role === Role.superAdmin;
    const [lastDraft] = await this.lessonRepo.query(
      `SELECT l.id, l.lesson_name, l.order_index, l.estimated_minutes, l.updated_at, un.number AS unit_number, un.title AS unit_title
         FROM lessons l LEFT JOIN units un ON un.id = l.unit_id
        WHERE l.status = $1
        ORDER BY l.updated_at DESC LIMIT 1`,
      [LessonStatus.draft],
    );
    const [units, lessons, struggling] = await Promise.all([
      this.unitRepo.query(`SELECT id, number, title FROM units ORDER BY number ASC`),
      this.lessonRepo.query(
        `SELECT id, unit_id, order_index, status, lesson_name FROM lessons
          WHERE status <> $1 ORDER BY order_index ASC`,
        [LessonStatus.archived],
      ),
      this.lessonRepo.query(
        `SELECT l.id, l.lesson_name, l.order_index, un.number AS unit_number,
                round(avg(p.score))::int AS avg_score, count(*)::int AS students
           FROM lesson_progress p
           JOIN lessons l ON l.id = p.lesson_id
           JOIN users u ON u.id = p.user_id AND u.is_guest = false
           LEFT JOIN units un ON un.id = l.unit_id
          WHERE p.score IS NOT NULL
            AND ($1::boolean OR EXISTS (SELECT 1 FROM group_members m JOIN groups g ON g.id = m.group_id
                                          WHERE m.user_id = p.user_id AND g.teacher_id = $2))
          GROUP BY l.id, l.lesson_name, l.order_index, un.number
         HAVING count(*) >= 3
          ORDER BY avg(p.score) ASC
          LIMIT 3`,
        [isAdmin, viewer.sub],
      ),
    ]);

    const code = (unit: number | null, order: number) => (unit != null ? `${unit}.${order}` : `${order}`);
    const draftInfo = lastDraft ? (await this.getBlockInfo([lastDraft.id])).get(lastDraft.id) : undefined;

    return {
      lastDraft: lastDraft
        ? {
            id: lastDraft.id,
            title: lastDraft.lesson_name,
            lessonCode: lastDraft.unit_number != null ? code(lastDraft.unit_number, lastDraft.order_index) : null,
            unitTitle: lastDraft.unit_title ?? null,
            estimatedMinutes: lastDraft.estimated_minutes,
            updatedAt: lastDraft.updated_at,
            blockTypes: draftInfo?.types ?? [],
          }
        : null,
      units: [
        ...units.map((u: any) => ({
          id: u.id,
          number: u.number,
          title: u.title,
          lessons: lessons
            .filter((l: any) => l.unit_id === u.id)
            .map((l: any) => ({ id: l.id, code: code(u.number, l.order_index), title: l.lesson_name, status: l.status })),
        })),
      ].filter((u) => u.lessons.length),
      struggling: struggling.map((s: any) => ({
        id: s.id,
        title: s.lesson_name,
        lessonCode: code(s.unit_number, s.order_index),
        avgScore: s.avg_score,
        students: s.students,
      })),
    };
  }

  async createLesson(dto: CreateLessonDto) {
    let unitId: string | null = null;
    if (dto.unitNumber != null) {
      const unit = await this.unitRepo.findOne({ where: { number: dto.unitNumber } });
      if (!unit) throw new NotFoundException(`Unit ${dto.unitNumber} topilmadi`);
      unitId = unit.id;
    }
    const lesson = this.lessonRepo.create({
      lessonName: dto.title,
      orderIndex: dto.orderIndex ?? 0,
      cefrLevel: dto.cefrLevel ?? null,
      unitId,
      status: LessonStatus.draft,
    });
    const saved = await this.lessonRepo.save(lesson);
    return { id: saved.id, title: saved.lessonName, status: saved.status, createdAt: saved.createdAt };
  }

  /**
   * Dars muharriri KPI: shu darsni boshlagan / yakunlagan o'quvchilar, o'rtacha ball (yakunlaganlar),
   * qiyin mashqlar (ilova ichidagi mashqlar — `exercise_results`, har o'quvchining eng yaxshi foizi
   * o'rtachasi < 50%). Teacher — faqat o'zi o'qitadigan guruhlardagi o'quvchilar, admin — hammasi. Mehmonlar kirmaydi.
   */
  async getLessonStats(lessonId: string, viewer: { sub: string; role: string }) {
    await this.verifyLesson(lessonId);
    const isAdmin = viewer.role === Role.admin || viewer.role === Role.superAdmin;
    const scope = `
      SELECT u.id FROM users u
       WHERE u.role = 'student' AND u.is_guest = false
         AND ($2::boolean OR EXISTS (
               SELECT 1 FROM group_members m JOIN groups g ON g.id = m.group_id
                WHERE m.user_id = u.id AND g.teacher_id = $3))`;
    const [progress, hard] = await Promise.all([
      this.lessonRepo.manager.query<{ started: number; completed: number; avg_score: number | null }[]>(
        `WITH s AS (${scope})
         SELECT COUNT(*) FILTER (WHERE lp.status <> 'not_started')::int AS started,
                COUNT(*) FILTER (WHERE lp.status = 'completed')::int AS completed,
                ROUND(AVG(lp.score) FILTER (WHERE lp.status = 'completed' AND lp.score IS NOT NULL))::int AS avg_score
           FROM lesson_progress lp JOIN s ON s.id = lp.user_id
          WHERE lp.lesson_id = $1`,
        [lessonId, isAdmin, viewer.sub],
      ),
      this.lessonRepo.manager.query<{ key: string; title: string | null; avg: number; users: number }[]>(
        `WITH s AS (${scope}), best AS (
           SELECT er.exercise_key, er.user_id, MAX(er.percent) AS pct, MAX(er.title) AS title
             FROM exercise_results er JOIN s ON s.id = er.user_id
            WHERE er.lesson_id = $1 AND split_part(er.exercise_key, ':', 2) <> 'verbs'
            GROUP BY er.exercise_key, er.user_id
         )
         SELECT exercise_key AS key, MAX(title) AS title, ROUND(AVG(pct))::int AS avg, COUNT(*)::int AS users
           FROM best GROUP BY exercise_key
         HAVING AVG(pct) < 50 AND COUNT(*) >= 2
          ORDER BY AVG(pct) ASC LIMIT 10`,
        [lessonId, isAdmin, viewer.sub],
      ),
    ]);
    // Qolip mashqlari bo'yicha to'g'ri javob ulushi (student_answers — har savolga oxirgi javob)
    const templates = await this.lessonRepo.manager.query<{ id: string; pct: number; users: number }[]>(
      `WITH s AS (${scope})
       SELECT ei.exercise_id AS id, ROUND(100.0 * AVG(CASE WHEN sa.is_correct THEN 1 ELSE 0 END))::int AS pct,
              COUNT(DISTINCT sa.user_id)::int AS users
         FROM student_answers sa
         JOIN s ON s.id = sa.user_id
         JOIN exercise_items ei ON ei.id = sa.question_id
        WHERE sa.lesson_id = $1
        GROUP BY ei.exercise_id`,
      [lessonId, isAdmin, viewer.sub],
    );
    const p = progress[0];
    return {
      /** Teacher qolip mashqlari: to'g'ri javob ulushi (o'quvchilar bo'yicha) */
      exercises: templates.map((t) => ({ id: t.id, pct: Number(t.pct), users: Number(t.users) })),
      started: Number(p?.started ?? 0),
      completed: Number(p?.completed ?? 0),
      avgScore: p?.avg_score == null ? null : Number(p.avg_score),
      hardExercises: hard.map((h) => ({ key: h.key, title: h.title, avgPercent: Number(h.avg), users: Number(h.users) })),
    };
  }

  /** Dars ma'lumoti (bloklarsiz) — bloklar controller'da `BlocksService.getBlocks` dan qo'shiladi */
  async getLessonById(lessonId: string) {
    const lesson = await this.lessonRepo.findOne({ where: { id: lessonId }, relations: ['unit'] });
    if (!lesson) throw new NotFoundException('Dars topilmadi');
    const info = (await this.getBlockInfo([lessonId])).get(lessonId) ?? { types: [], count: 0 };
    return this.formatLesson(lesson, info.types, info.count);
  }

  async updateLesson(lessonId: string, dto: UpdateLessonDto) {
    const lesson = await this.lessonRepo.findOne({ where: { id: lessonId }, relations: ['unit'] });
    if (!lesson) throw new NotFoundException('Dars topilmadi');
    if (dto.title      !== undefined) lesson.lessonName = dto.title;
    if (dto.orderIndex !== undefined) lesson.orderIndex  = dto.orderIndex;
    if (dto.cefrLevel  !== undefined) lesson.cefrLevel   = dto.cefrLevel;
    if (dto.estimatedMinutes !== undefined) lesson.estimatedMinutes = dto.estimatedMinutes;
    if (dto.unitNumber !== undefined) {
      if (dto.unitNumber === null) {
        lesson.unitId = null;
      } else {
        const unit = await this.unitRepo.findOne({ where: { number: dto.unitNumber } });
        if (!unit) throw new NotFoundException(`Unit ${dto.unitNumber} topilmadi`);
        lesson.unitId = unit.id;
      }
    }
    await this.lessonRepo.save(lesson);
    const updated = await this.lessonRepo.findOne({ where: { id: lessonId }, relations: ['unit'] });
    const blockInfoMap = await this.getBlockInfo([lessonId]);
    const info = blockInfoMap.get(lessonId) ?? { types: [], count: 0 };
    return this.formatLesson(updated!, info.types, info.count);
  }

  async deleteLesson(lessonId: string) {
    const lesson = await this.verifyLesson(lessonId);
    if (lesson.status !== LessonStatus.draft) throw new BadRequestException("Faqat qoralama darsni o'chirish mumkin");
    await this.lessonRepo.remove(lesson);
    return { message: "Dars o'chirildi" };
  }

  async publishLesson(lessonId: string) {
    const lesson = await this.verifyLesson(lessonId);
    lesson.status = LessonStatus.published;
    await this.lessonRepo.save(lesson);
    return { id: lesson.id, status: LessonStatus.published };
  }

  async revertToDraft(lessonId: string) {
    const lesson = await this.verifyLesson(lessonId);
    lesson.status = LessonStatus.draft;
    await this.lessonRepo.save(lesson);
    return { id: lesson.id, status: LessonStatus.draft };
  }

  async duplicateLesson(lessonId: string) {
    const original = await this.lessonRepo.findOne({ where: { id: lessonId } });
    if (!original) throw new NotFoundException('Dars topilmadi');
    const copy = this.lessonRepo.create({
      lessonName: `${original.lessonName} (copy)`,
      cefrLevel: original.cefrLevel,
      status: LessonStatus.draft,
    });
    const saved = await this.lessonRepo.save(copy);
    return { id: saved.id, title: saved.lessonName, status: saved.status, createdAt: saved.createdAt };
  }

  async getUnitNumbers() {
    const units = await this.unitRepo
      .createQueryBuilder('u')
      .innerJoin('lessons', 'l', 'l.unit_id = u.id')
      .select('DISTINCT u.number', 'number')
      .orderBy('u.number', 'ASC')
      .getRawMany();
    return { data: units.map((r) => Number(r.number)).filter((n) => !isNaN(n)) };
  }
}
