import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { FeedbackReport, SupportContextRef, SupportMessage } from 'src/common/core/entitys/support.entity';
import { NotificationType, Role } from 'src/common/utils/enum';
import { NotificationsService } from '../notifications/notifications.service';
import { ChatBus } from '../chat/chat-realtime';
import { CreateFeedbackDto, SendSupportMessageDto, TeacherReplyDto, UpdateFeedbackDto } from './dto/support.dto';

type Requester = { sub: string; role: string };

const ADMIN_ROLES: string[] = [Role.admin, Role.superAdmin];
/** O'quvchi kuniga shuncha xabar yubora oladi (spamdan himoya) */
const STUDENT_DAILY_LIMIT = 50;
/** «Dasturchiga» — kuniga shuncha xabar */
const FEEDBACK_DAILY_LIMIT = 10;

/**
 * YORDAM (2026-12-12).
 * O'quvchining o'qituvchisi = u a'zo bo'lgan FAOL guruhning `teacher_id` si (eng oxirgi qo'shilgan guruh).
 * O'qituvchi faqat o'z guruhlaridagi o'quvchilar suhbatini ko'radi; admin — hammasini.
 */
@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);

  constructor(
    private readonly ds: DataSource,
    @InjectRepository(SupportMessage) private readonly msgRepo: Repository<SupportMessage>,
    @InjectRepository(FeedbackReport) private readonly feedbackRepo: Repository<FeedbackReport>,
    private readonly notifications: NotificationsService,
    private readonly bus: ChatBus,
  ) {}

  // ── Real vaqt (2026-12-19): /chat socket orqali, polling o'rniga ──────────
  /** O'quvchining barcha faol guruhlari o'qituvchilari (2+ guruh bo'lsa hammasi ko'radi) */
  private async teachersOf(studentId: string): Promise<string[]> {
    const rows: { teacher_id: string }[] = await this.ds.query(
      `SELECT DISTINCT g.teacher_id FROM group_members gm JOIN groups g ON g.id = gm.group_id
        WHERE gm.user_id = $1 AND g.status = 'active' AND g.teacher_id IS NOT NULL`,
      [studentId],
    );
    return rows.map((r) => r.teacher_id);
  }

  /** `support:message` — o'quvchiga va uning o'qituvchilariga (panel ochiq bo'lsa darhol chiqadi) */
  private async emitMessage(m: SupportMessage) {
    try {
      const teachers = await this.teachersOf(m.studentId);
      this.bus.publish({
        recipients: [...new Set([m.studentId, ...teachers, ...(m.teacherId ? [m.teacherId] : [])])],
        event: 'support:message',
        data: {
          studentId: m.studentId,
          message: {
            id: m.id,
            body: m.body,
            fromStudent: m.senderRole === 'student',
            topic: m.topic,
            context: m.context,
            contextRef: m.contextRef ?? null,
            imageUrl: m.imageUrl ?? null,
            readAt: m.readAt,
            createdAt: m.createdAt,
          },
        },
      });
    } catch (e) {
      this.logger.warn(`support emit: ${(e as Error).message}`);
    }
  }

  /** `support:read` — kimdir suhbatni o'qidi (✓✓ belgisi uchun) */
  private async emitRead(studentId: string, by: 'student' | 'teacher') {
    try {
      const teachers = await this.teachersOf(studentId);
      this.bus.publish({ recipients: [studentId, ...teachers], event: 'support:read', data: { studentId, by } });
    } catch {
      /* e'tiborsiz */
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // O'QUVCHI
  // ══════════════════════════════════════════════════════════════════════════

  /** O'quvchining o'qituvchisi (faol guruhdan) — yo'q bo'lsa null */
  private async teacherOf(studentId: string) {
    const rows: any[] = await this.ds.query(
      `SELECT u.id, u.first_name, u.last_name, u.avatar_url
         FROM group_members gm
         JOIN groups g ON g.id = gm.group_id
         JOIN users u ON u.id = g.teacher_id
        WHERE gm.user_id = $1 AND g.status = 'active' AND g.teacher_id IS NOT NULL
        ORDER BY g.created_at DESC
        LIMIT 1`,
      [studentId],
    );
    const r = rows[0];
    return r ? { id: r.id as string, firstName: r.first_name, lastName: r.last_name, avatarUrl: r.avatar_url ?? null } : null;
  }

  async studentThread(user: Requester) {
    const teacher = await this.teacherOf(user.sub);
    const messages = await this.msgRepo.find({
      where: { studentId: user.sub },
      order: { createdAt: 'DESC' },
      take: 200,
    });
    messages.reverse();
    const unreadCount = messages.filter((m) => m.senderRole === 'teacher' && !m.readAt).length;
    return {
      teacher: teacher ? { firstName: teacher.firstName, lastName: teacher.lastName, avatarUrl: teacher.avatarUrl } : null,
      messages: messages.map((m) => this.formatForStudent(m)),
      unreadCount,
    };
  }

  /** O'quvchi suhbatni ochdi — o'qituvchi xabarlari o'qildi */
  async studentMarkRead(user: Requester) {
    await this.msgRepo
      .createQueryBuilder()
      .update(SupportMessage)
      .set({ readAt: () => 'now()' })
      .where('student_id = :id AND sender_role = :r AND read_at IS NULL', { id: user.sub, r: 'teacher' })
      .execute();
    void this.emitRead(user.sub, 'student');
    return { ok: true };
  }

  async studentSend(user: Requester, dto: SendSupportMessageDto) {
    if (user.role !== Role.student) throw new ForbiddenException("Yordam suhbati faqat o'quvchilar uchun");
    const body = (dto.body ?? '').trim();
    const imageUrl = dto.imageUrl ?? null;
    if (!body && !imageUrl) throw new BadRequestException("Xabar bo'sh");

    const [{ n }] = await this.ds.query(
      `SELECT COUNT(*)::int AS n FROM support_messages
        WHERE student_id = $1 AND sender_role = 'student' AND created_at > now() - interval '1 day'`,
      [user.sub],
    );
    if (n >= STUDENT_DAILY_LIMIT) throw new BadRequestException("Bugungi xabarlar chegarasi tugadi. Ertaga yozing.");

    const teacher = await this.teacherOf(user.sub);
    if (!teacher) throw new BadRequestException("Sizda hali o'qituvchi yo'q — guruhga qo'shilgach yozishingiz mumkin");

    const msg = await this.msgRepo.save(
      this.msgRepo.create({
        studentId: user.sub,
        teacherId: teacher.id,
        senderId: user.sub,
        senderRole: 'student',
        body,
        topic: dto.topic ?? null,
        context: dto.context?.trim() || null,
        contextRef: this.cleanRef(dto.contextRef),
        imageUrl,
        readAt: null,
      }),
    );

    // O'qituvchiga bildirishnoma (veb panel ro'yxatiga + ilova bo'lsa push). Xato so'rovni yiqitmaydi.
    void this.emitMessage(msg);
    const name = await this.displayName(user.sub);
    const teachers = await this.teachersOf(user.sub);
    this.notifications
      .notify(teachers.length ? teachers : [teacher.id], {
        type: NotificationType.message,
        title: `Yordam: ${name}`,
        body: body ? body.slice(0, 140) : '📷 Rasm',
        senderId: user.sub,
        referenceId: user.sub,
        referenceType: 'support',
        channel: 'teacher',
      })
      .catch((e) => this.logger.warn(`support notify: ${e?.message ?? e}`));

    return this.formatForStudent(msg);
  }

  async createFeedback(user: Requester, dto: CreateFeedbackDto) {
    const [{ n }] = await this.ds.query(
      `SELECT COUNT(*)::int AS n FROM feedback_reports WHERE user_id = $1 AND created_at > now() - interval '1 day'`,
      [user.sub],
    );
    if (n >= FEEDBACK_DAILY_LIMIT) throw new BadRequestException("Bugungi xabarlar chegarasi tugadi. Ertaga yozing.");
    const meta = this.cleanMeta(dto.meta);
    const r = await this.feedbackRepo.save(
      this.feedbackRepo.create({
        userId: user.sub,
        kind: dto.kind,
        body: dto.body.trim(),
        meta,
        screenshotUrl: dto.screenshotUrl ?? null,
        status: 'new',
      }),
    );
    return { id: r.id };
  }

  /** «Dasturchiga» suhbati: foydalanuvchining xabarlari (eski → yangi) va admin javoblari */
  async myFeedback(user: Requester) {
    const rows = await this.feedbackRepo.find({ where: { userId: user.sub }, order: { createdAt: 'DESC' }, take: 100 });
    rows.reverse();
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      body: r.body,
      screenshotUrl: r.screenshotUrl ?? null,
      status: r.status,
      reply: r.reply ?? null,
      repliedAt: r.repliedAt ?? null,
      createdAt: r.createdAt,
    }));
  }

  // ══════════════════════════════════════════════════════════════════════════
  // O'QITUVCHI — «Yordam xabarlari»
  // ══════════════════════════════════════════════════════════════════════════

  /** Suhbatlar ro'yxati: o'quvchi, guruh, oxirgi xabar, o'qilmaganlar (bitta so'rov) */
  async teacherThreads(user: Requester, filter?: string) {
    const isAdmin = ADMIN_ROLES.includes(user.role);
    const rows: any[] = await this.ds.query(
      `WITH last AS (
         SELECT DISTINCT ON (m.student_id) m.student_id, m.body, m.image_url, m.sender_role, m.topic, m.context, m.created_at
           FROM support_messages m
          ORDER BY m.student_id, m.created_at DESC
       ), unread AS (
         SELECT student_id, COUNT(*)::int AS n
           FROM support_messages
          WHERE sender_role = 'student' AND read_at IS NULL
          GROUP BY student_id
       ), grp AS (
         SELECT DISTINCT ON (gm.user_id) gm.user_id, g.id AS group_id, g.name AS group_name, g.teacher_id
           FROM group_members gm JOIN groups g ON g.id = gm.group_id
          WHERE g.status = 'active'
          ORDER BY gm.user_id, g.created_at DESC
       )
       SELECT l.student_id, l.body, l.image_url, l.sender_role, l.topic, l.context, l.created_at,
              COALESCE(un.n, 0) AS unread,
              u.first_name, u.last_name, u.avatar_url,
              grp.group_id, grp.group_name
         FROM last l
         JOIN users u ON u.id = l.student_id
         LEFT JOIN unread un ON un.student_id = l.student_id
         LEFT JOIN grp ON grp.user_id = l.student_id
        WHERE ($1::boolean OR EXISTS (
                SELECT 1 FROM group_members gm2 JOIN groups g2 ON g2.id = gm2.group_id
                 WHERE gm2.user_id = l.student_id AND g2.status = 'active' AND g2.teacher_id = $2))
          AND ($3::text IS NULL OR ($3 = 'unread' AND COALESCE(un.n, 0) > 0))
        ORDER BY (COALESCE(un.n, 0) > 0) DESC, l.created_at DESC
        LIMIT 200`,
      [isAdmin, user.sub, filter === 'unread' ? 'unread' : null],
    );
    return rows.map((r) => ({
      student: { id: r.student_id, firstName: r.first_name, lastName: r.last_name, avatarUrl: r.avatar_url ?? null },
      group: r.group_id ? { id: r.group_id, name: r.group_name } : null,
      last: {
        body: r.body || (r.image_url ? '📷 Rasm' : ''),
        fromStudent: r.sender_role === 'student',
        topic: r.topic,
        context: r.context,
        createdAt: r.created_at,
      },
      unread: Number(r.unread) || 0,
    }));
  }

  /** O'qilmagan suhbatlar soni — sidebar belgisi uchun */
  async teacherUnread(user: Requester) {
    const isAdmin = ADMIN_ROLES.includes(user.role);
    const [{ n }] = await this.ds.query(
      `SELECT COUNT(DISTINCT m.student_id)::int AS n
         FROM support_messages m
        WHERE m.sender_role = 'student' AND m.read_at IS NULL
          AND ($1::boolean OR EXISTS (
                SELECT 1 FROM group_members gm JOIN groups g ON g.id = gm.group_id
                 WHERE gm.user_id = m.student_id AND g.status = 'active' AND g.teacher_id = $2))`,
      [isAdmin, user.sub],
    );
    return { threads: n };
  }

  async teacherThread(user: Requester, studentId: string) {
    const student = await this.assertTeacherOf(user, studentId);
    const messages = await this.msgRepo.find({ where: { studentId }, order: { createdAt: 'DESC' }, take: 300 });
    messages.reverse();
    // Ochildi — o'quvchi xabarlari o'qildi
    await this.msgRepo
      .createQueryBuilder()
      .update(SupportMessage)
      .set({ readAt: () => 'now()' })
      .where('student_id = :id AND sender_role = :r AND read_at IS NULL', { id: studentId, r: 'student' })
      .execute();
    void this.emitRead(studentId, 'teacher');
    return {
      student,
      messages: messages.map((m) => ({
        id: m.id,
        body: m.body,
        fromStudent: m.senderRole === 'student',
        topic: m.topic,
        context: m.context,
        contextRef: m.contextRef ?? null,
        imageUrl: m.imageUrl ?? null,
        readAt: m.readAt,
        createdAt: m.createdAt,
      })),
    };
  }

  async teacherReply(user: Requester, studentId: string, dto: TeacherReplyDto) {
    await this.assertTeacherOf(user, studentId);
    const body = dto.body.trim();
    if (!body) throw new BadRequestException("Xabar bo'sh");
    const msg = await this.msgRepo.save(
      this.msgRepo.create({
        studentId,
        teacherId: user.sub,
        senderId: user.sub,
        senderRole: 'teacher',
        body,
        topic: null,
        context: null,
        readAt: null,
      }),
    );
    void this.emitMessage(msg);
    const name = await this.displayName(user.sub);
    this.notifications
      .notify([studentId], {
        type: NotificationType.teacher_message,
        title: `${name} javob berdi`,
        body: body.slice(0, 140),
        senderId: user.sub,
        referenceType: 'support',
        action: { type: 'support', label: 'Yordam' },
        channel: 'teacher',
        preference: 'teacherMessages',
      })
      .catch((e) => this.logger.warn(`support notify: ${e?.message ?? e}`));
    return {
      id: msg.id,
      body: msg.body,
      fromStudent: false,
      topic: null,
      context: null,
      readAt: null,
      createdAt: msg.createdAt,
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // ADMIN — «Nosozlik va takliflar»
  // ══════════════════════════════════════════════════════════════════════════

  async adminFeedbackList(q: { status?: string; kind?: string }) {
    const status = ['new', 'in_review', 'fixed', 'rejected'].includes(q.status ?? '') ? q.status! : null;
    const kind = ['bug', 'idea'].includes(q.kind ?? '') ? q.kind! : null;
    const rows: any[] = await this.ds.query(
      `SELECT f.id, f.kind, f.body, f.meta, f.screenshot_url, f.status, f.admin_note, f.reply, f.replied_at, f.created_at, f.resolved_at,
              u.id AS user_id, u.first_name, u.last_name, u.username, u.role
         FROM feedback_reports f
         JOIN users u ON u.id = f.user_id
        WHERE ($1::text IS NULL OR f.status = $1) AND ($2::text IS NULL OR f.kind = $2)
        ORDER BY (f.status = 'new') DESC, f.created_at DESC
        LIMIT 300`,
      [status, kind],
    );
    const [counts] = await this.ds.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'new')::int AS "new",
              COUNT(*) FILTER (WHERE status = 'in_review')::int AS "inReview",
              COUNT(*) FILTER (WHERE status = 'fixed')::int AS "fixed",
              COUNT(*) FILTER (WHERE kind = 'bug')::int AS "bugs",
              COUNT(*) FILTER (WHERE kind = 'idea')::int AS "ideas"
         FROM feedback_reports`,
    );
    return {
      counts,
      items: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        body: r.body,
        meta: r.meta ?? {},
        screenshotUrl: r.screenshot_url,
        status: r.status,
        adminNote: r.admin_note,
        reply: r.reply ?? null,
        repliedAt: r.replied_at ?? null,
        createdAt: r.created_at,
        resolvedAt: r.resolved_at,
        user: { id: r.user_id, firstName: r.first_name, lastName: r.last_name, username: r.username, role: r.role },
      })),
    };
  }

  async adminFeedbackUpdate(id: string, dto: UpdateFeedbackDto) {
    const r = await this.feedbackRepo.findOne({ where: { id } });
    if (!r) throw new NotFoundException('Xabar topilmadi');
    if (dto.status) {
      r.status = dto.status;
      r.resolvedAt = dto.status === 'fixed' || dto.status === 'rejected' ? new Date() : null;
    }
    if (dto.adminNote !== undefined) r.adminNote = dto.adminNote.trim() || null;
    const reply = dto.reply?.trim();
    const sendReply = !!reply && reply !== r.reply;
    if (sendReply) {
      r.reply = reply!;
      r.repliedAt = new Date();
    }
    await this.feedbackRepo.save(r);
    if (sendReply) {
      this.bus.publish({ recipients: [r.userId], event: 'feedback:reply', data: { id: r.id, reply: r.reply, repliedAt: r.repliedAt } });
      // Foydalanuvchiga: ilova bildirishnomalari ro'yxati + push. Xato so'rovni yiqitmaydi.
      this.notifications
        .notify([r.userId], {
          type: NotificationType.system,
          title: r.kind === 'bug' ? 'Nosozlik xabaringizga javob' : 'Taklifingizga javob',
          body: reply!.slice(0, 500),
          referenceId: r.id,
          referenceType: 'feedback',
        })
        .catch((e) => this.logger.warn(`feedback reply notify: ${e?.message ?? e}`));
    }
    return { ok: true };
  }

  // ── Ichki ────────────────────────────────────────────────────────────────

  private async assertTeacherOf(user: Requester, studentId: string) {
    const rows: any[] = await this.ds.query(
      `SELECT u.id, u.first_name, u.last_name, u.avatar_url, u.username,
              (SELECT g.name FROM group_members gm JOIN groups g ON g.id = gm.group_id
                WHERE gm.user_id = u.id AND g.status = 'active' ORDER BY g.created_at DESC LIMIT 1) AS group_name,
              EXISTS (SELECT 1 FROM group_members gm JOIN groups g ON g.id = gm.group_id
                       WHERE gm.user_id = u.id AND g.status = 'active' AND g.teacher_id = $2) AS mine
         FROM users u WHERE u.id = $1`,
      [studentId, user.sub],
    );
    const r = rows[0];
    if (!r) throw new NotFoundException("O'quvchi topilmadi");
    if (!r.mine && !ADMIN_ROLES.includes(user.role)) throw new ForbiddenException("Bu o'quvchi sizning guruhingizda emas");
    return {
      id: r.id as string,
      firstName: r.first_name,
      lastName: r.last_name,
      avatarUrl: r.avatar_url ?? null,
      username: r.username,
      groupName: r.group_name ?? null,
    };
  }

  private async displayName(userId: string) {
    const [u] = await this.ds.query(`SELECT first_name, last_name FROM users WHERE id = $1`, [userId]);
    return [u?.first_name, u?.last_name].filter(Boolean).join(' ') || 'Foydalanuvchi';
  }

  private formatForStudent(m: SupportMessage) {
    return {
      id: m.id,
      body: m.body,
      fromMe: m.senderRole === 'student',
      topic: m.topic,
      context: m.context,
      contextRef: m.contextRef ?? null,
      imageUrl: m.imageUrl ?? null,
      readAt: m.readAt,
      createdAt: m.createdAt,
    };
  }

  /** Dars havolasi: faqat uuid dars, ma'lum bo'lim, qisqa nom */
  private cleanRef(r?: { lessonId?: unknown; tab?: unknown; title?: unknown }): SupportContextRef | null {
    if (!r || typeof r.lessonId !== 'string' || !/^[0-9a-f-]{36}$/i.test(r.lessonId)) return null;
    const tab = typeof r.tab === 'string' && ['grammar', 'reading', 'listening', 'vocabulary', 'test'].includes(r.tab) ? r.tab : undefined;
    const title = typeof r.title === 'string' ? r.title.trim().slice(0, 120) || undefined : undefined;
    return { lessonId: r.lessonId, tab, title };
  }

  /** Faqat oddiy qiymatlar, kalit soni va uzunligi cheklangan */
  private cleanMeta(meta?: Record<string, unknown>) {
    const out: Record<string, string | number | boolean> = {};
    if (!meta) return out;
    for (const [k, v] of Object.entries(meta).slice(0, 20)) {
      if (typeof v === 'string') out[k.slice(0, 40)] = v.slice(0, 200);
      else if (typeof v === 'number' || typeof v === 'boolean') out[k.slice(0, 40)] = v;
    }
    return out;
  }
}
