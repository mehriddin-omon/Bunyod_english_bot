import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { HelpArticle } from 'src/common/core/entitys/help-article.entity';
import { CreateHelpArticleDto, UpdateHelpArticleDto } from './help.dto';

/** «Qanday ishlaydi» qo'llanmasi (2026-12-20) */
@Injectable()
export class HelpService {
  constructor(
    @InjectRepository(HelpArticle)
    private readonly repo: Repository<HelpArticle>,
  ) {}

  private view(a: HelpArticle, withBody = true) {
    return {
      id: a.id,
      slug: a.slug,
      section: a.section,
      title: a.title,
      ...(withBody ? { body: a.body } : {}),
      orderIndex: a.orderIndex,
      published: a.published,
      updatedAt: a.updatedAt.toISOString(),
    };
  }

  /** O'quvchi: nashr qilinganlar, bo'lim va tartib bo'yicha (matni bilan — ilova keshlab, internetsiz ham ochadi) */
  async list() {
    const rows = await this.repo.find({
      where: { published: true },
      order: { section: 'ASC', orderIndex: 'ASC', title: 'ASC' },
    });
    return { articles: rows.map((a) => this.view(a)) };
  }

  async bySlug(slug: string) {
    const a = await this.repo.findOne({ where: { slug, published: true } });
    if (!a) throw new NotFoundException('Maqola topilmadi');
    return this.view(a);
  }

  /** Teacher panel: hammasi (qoralamalar ham) */
  async teacherList() {
    const rows = await this.repo.find({
      order: { section: 'ASC', orderIndex: 'ASC', title: 'ASC' },
    });
    return { articles: rows.map((a) => this.view(a)) };
  }

  async create(userId: string, dto: CreateHelpArticleDto) {
    if (await this.repo.exist({ where: { slug: dto.slug } }))
      throw new ConflictException('Bu slug band');
    const a = this.repo.create({
      slug: dto.slug,
      section: dto.section.trim(),
      title: dto.title.trim(),
      body: dto.body,
      orderIndex: dto.orderIndex ?? 0,
      published: dto.published ?? false,
      updatedBy: userId,
    });
    return this.view(await this.repo.save(a));
  }

  async update(userId: string, id: string, dto: UpdateHelpArticleDto) {
    const a = await this.repo.findOne({ where: { id } });
    if (!a) throw new NotFoundException('Maqola topilmadi');
    if (
      dto.slug &&
      dto.slug !== a.slug &&
      (await this.repo.exist({ where: { slug: dto.slug } }))
    )
      throw new ConflictException('Bu slug band');
    if (dto.slug !== undefined) a.slug = dto.slug;
    if (dto.section !== undefined) a.section = dto.section.trim();
    if (dto.title !== undefined) a.title = dto.title.trim();
    if (dto.body !== undefined) a.body = dto.body;
    if (dto.orderIndex !== undefined) a.orderIndex = dto.orderIndex;
    if (dto.published !== undefined) a.published = dto.published;
    a.updatedBy = userId;
    return this.view(await this.repo.save(a));
  }

  async remove(id: string) {
    const res = await this.repo.delete({ id });
    if (!res.affected) throw new NotFoundException('Maqola topilmadi');
    return { deleted: true };
  }
}
