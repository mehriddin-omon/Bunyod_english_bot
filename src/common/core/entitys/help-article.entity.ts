import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';

/**
 * «QANDAY ISHLAYDI» qo'llanmasi (2026-12-20, Mehriddin): ilova mexanizmlari (lug'at foizi, takror, coin…)
 * tushuntiriladigan maqolalar. Matn backendda — o'zgartirish uchun ilova build kerak emas.
 * `body` — cheklangan markdown: `#`/`##` sarlavha, paragraf, `- ` ro'yxat, `**qalin**`, `[matn](help:slug | https://…)`.
 */
@Entity({ name: 'help_articles' })
export class HelpArticle extends BaseEntity {
  /** havolalarda: `help/lugat-foizi`, ilovada `HelpArticle` ekrani shu bilan ochiladi */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 64 })
  slug: string;

  /** ro'yxatdagi guruh: «Lug'at», «Coin va reyting»… */
  @Column({ type: 'varchar', length: 80 })
  section: string;

  @Column({ type: 'varchar', length: 160 })
  title: string;

  @Column({ type: 'text' })
  body: string;

  @Column({ type: 'int', name: 'order_index', default: 0 })
  orderIndex: number;

  /** false — o'quvchiga ko'rinmaydi (qoralama) */
  @Column({ type: 'boolean', default: false })
  published: boolean;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy: string | null;
}
