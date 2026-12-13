import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

export type VocabLinkKind = 'syn' | 'ant';

/**
 * Ikki MA'NO orasidagi bog'lanish (2026-12-09): sinonim yoki antonim, ikki tomonlama — bitta qator.
 * Kalit — `so'z|tarjima` (kichik harf, `meaningKey()`), `a_key < b_key`. Juftlik id emas, chunki dars
 * lug'ati yangi to'plamga almashtirilganda juftliklar qayta yaratiladi, bog'lanish esa saqlanishi kerak.
 * Teacher faqat bazada BOR ma'noni tanlay oladi (tekshiruv servisda).
 */
@Entity({ name: 'vocabulary_meaning_links' })
@Unique('UQ_vocab_link_pair', ['aKey', 'bKey'])
@Index('IDX_vocab_link_b_key', ['bKey'])
export class VocabularyMeaningLink {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 400, name: 'a_key' })
  aKey: string;

  @Column({ type: 'varchar', length: 400, name: 'b_key' })
  bKey: string;

  @Column({ type: 'varchar', length: 3, name: 'kind' })
  kind: VocabLinkKind;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
