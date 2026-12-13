import { Column, Entity } from 'typeorm';
import { BaseEntity } from './base.entity';

/**
 * Lug'at TO'PLAMI (2026-12-09): ma'nolar guruhi — Sayohat, Oila, Mevalar…
 * Ilovada YouTube Shorts kanali kabi sahifa: belgi (ikonka + rang yoki rasm/stiker), nom, so'zlar to'ri.
 * Ma'noga (juftlikka) bog'lanadi: `vocabulary_relations.category_id`. Nom `lower(name)` bo'yicha noyob.
 */
@Entity({ name: 'vocabulary_categories' })
export class VocabularyCategory extends BaseEntity {
  @Column({ type: 'varchar', length: 80, name: 'name' })
  name: string;

  @Column({ type: 'int', name: 'order_index', default: 0 })
  orderIndex: number;

  /** Ikonka nomi (lucide: plane, apple, users…) — rasm bo'lmasa ko'rsatiladi */
  @Column({ type: 'varchar', length: 40, name: 'icon', nullable: true })
  icon: string | null;

  /** Belgi rangi (#E95B10) */
  @Column({ type: 'varchar', length: 20, name: 'color', nullable: true })
  color: string | null;

  /** Yuklangan rasm yoki stiker — bo'lsa ikonka o'rniga */
  @Column({ type: 'varchar', name: 'image_url', nullable: true })
  imageUrl: string | null;
}
