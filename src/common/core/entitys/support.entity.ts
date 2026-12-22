import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from './base.entity';
import { User } from './user.entity';

/**
 * YORDAM (2026-12-12) — ilovaning «Yordam» tabi.
 *
 * `support_messages` — o'quvchi ↔ o'qituvchi shaxsiy suhbati. Suhbat = o'quvchi (`student_id`),
 * alohida «thread» jadvali yo'q. Xabarni o'quvchi va uning guruh o'qituvchisi (hamda admin) ko'radi.
 * `teacher_id` — xabar yozilgan paytdagi o'qituvchi (o'quvchi guruh almashtirsa tarix yo'qolmaydi).
 *
 * `feedback_reports` — «Dasturchiga»: nosozlik xabari yoki taklif, admin panelida ko'riladi.
 */
export type SupportTopic = 'lesson' | 'homework' | 'other';
/** Dars havolasi: tab — 'grammar' | 'reading' | 'listening' | 'vocabulary' | 'test' */
export interface SupportContextRef {
  lessonId: string;
  tab?: string;
  title?: string;
}

export type SupportSenderRole = 'student' | 'teacher';

@Entity({ name: 'support_messages' })
@Index(['studentId', 'createdAt'])
export class SupportMessage extends BaseEntity {
  @Column({ type: 'uuid', name: 'student_id' })
  studentId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'student_id' })
  student: User;

  @Column({ type: 'uuid', name: 'teacher_id', nullable: true })
  teacherId: string | null;

  @Column({ type: 'uuid', name: 'sender_id' })
  senderId: string;

  @Column({ type: 'varchar', length: 16, name: 'sender_role' })
  senderRole: SupportSenderRole;

  @Column({ type: 'text' })
  body: string;

  @Column({ type: 'varchar', length: 16, nullable: true })
  topic: SupportTopic | null;

  /** Savol yuborilgan joy (masalan «5-dars · Grammar») — o'qituvchiga kontekst */
  @Column({ type: 'varchar', length: 200, nullable: true })
  context: string | null;

  /** «Ustozga savol» qaysi dars/bo'limdan (2026-12-19) — ilova va panelda bosiladigan karta */
  @Column({ type: 'jsonb', name: 'context_ref', nullable: true })
  contextRef: SupportContextRef | null;

  /** Biriktirilgan rasm (skrinshot) — /uploads/images/... (2026-12-18) */
  @Column({ type: 'varchar', length: 500, name: 'image_url', nullable: true })
  imageUrl: string | null;

  /** Qarshi tomon o'qigan vaqt */
  @Column({ type: 'timestamptz', name: 'read_at', nullable: true })
  readAt: Date | null;
}

export type FeedbackKind = 'bug' | 'idea';
export type FeedbackStatus = 'new' | 'in_review' | 'fixed' | 'rejected';

@Entity({ name: 'feedback_reports' })
@Index(['status', 'createdAt'])
export class FeedbackReport extends BaseEntity {
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'varchar', length: 8 })
  kind: FeedbackKind;

  @Column({ type: 'text' })
  body: string;

  /** Ilova versiyasi, qurilma, OS, ekran — ilova avtomatik yuboradi */
  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  meta: Record<string, unknown>;

  @Column({ type: 'varchar', length: 500, name: 'screenshot_url', nullable: true })
  screenshotUrl: string | null;

  @Column({ type: 'varchar', length: 16, default: 'new' })
  status: FeedbackStatus;

  /** Admin izohi (o'quvchiga ko'rinmaydi) */
  @Column({ type: 'text', name: 'admin_note', nullable: true })
  adminNote: string | null;

  @Column({ type: 'timestamptz', name: 'resolved_at', nullable: true })
  resolvedAt: Date | null;

  /** Admin javobi — foydalanuvchiga bildirishnoma bo'lib boradi (2026-12-18) */
  @Column({ type: 'text', nullable: true })
  reply: string | null;

  @Column({ type: 'timestamptz', name: 'replied_at', nullable: true })
  repliedAt: Date | null;
}
