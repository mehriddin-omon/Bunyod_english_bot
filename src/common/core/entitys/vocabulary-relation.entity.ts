import { Column, Entity, ManyToOne, JoinColumn, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import { Vocabulary } from './vocabulary.entity';
import { VocabularyCategory } from './vocabulary-category.entity';
import { PartOfSpeech } from 'src/common/utils/enum';

/** Birga ishlatiladigan so'z (kollokatsiya): «make a decision» = «qaror qabul qilmoq» */
export interface VocabCollocation {
  en: string;
  uz: string | null;
}

@Entity({ name: 'vocabulary_relations' })
@Index('IDX_vocab_rel_vocabulary_id', ['vocabularyId'])
@Index('IDX_vocab_rel_translation_id', ['translationId'])
@Index('IDX_vocab_rel_category_id', ['categoryId'])
export class VocabularyRelation extends BaseEntity {
  @Column({ type: 'uuid', name: 'vocabulary_id' })
  vocabularyId: string;

  @ManyToOne(() => Vocabulary, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'vocabulary_id' })
  vocabulary: Vocabulary;

  @Column({ type: 'uuid', name: 'translation_id' })
  translationId: string;

  @ManyToOne(() => Vocabulary, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'translation_id' })
  translation: Vocabulary;

  @Column({ type: 'bigint', name: 'attempts', default: 0, transformer: { from: Number, to: (v) => v } })
  attempts: number;

  @Column({ type: 'bigint', name: 'wrong_attempts', default: 0, transformer: { from: Number, to: (v) => v } })
  wrongAttempts: number;

  @Column({ type: 'float', name: 'difficulty', default: 0 })
  difficulty: number;

  /**
   * (2026-12-20) Teacher «Qiyinlik»: faqat kunning BIRINCHI javoblari (xotiradan topish) — barcha o'quvchilar.
   * Bir sessiyadagi qayta so'rashlar `attempts/wrong_attempts` ga kiradi, bularga emas.
   */
  @Column({ type: 'int', name: 'recall_attempts', default: 0 })
  recallAttempts: number;

  @Column({ type: 'int', name: 'recall_wrong', default: 0 })
  recallWrong: number;

  // ── Ma'no darajasidagi ma'lumot (2026-12-09): bitta juftlik = bitta lenta kartasi ──────────
  // ring = uzuk (ot, uzuk rasmi) / jiringlamoq (fe'l) — turkum va rasm ma'noniki, bo'sh bo'lsa so'zniki.

  /** So'z turkumi shu ma'noda (bo'sh — `vocabulary.pos`) */
  @Column({ type: 'varchar', name: 'pos', enum: PartOfSpeech, nullable: true })
  pos: PartOfSpeech | null;

  /** Shu ma'noning rasmi (bo'sh — `vocabulary.imageUrl`) */
  @Column({ type: 'varchar', name: 'image_url', nullable: true })
  imageUrl: string | null;

  /** Kollokatsiyalar — birga ishlatiladigan so'zlar */
  @Column({ type: 'jsonb', name: 'collocations', default: () => "'[]'" })
  collocations: VocabCollocation[];

  @Column({ type: 'uuid', name: 'category_id', nullable: true })
  categoryId: string | null;

  @ManyToOne(() => VocabularyCategory, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'category_id' })
  category: VocabularyCategory | null;
}
