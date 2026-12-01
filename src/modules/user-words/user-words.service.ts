import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, ILike, LessThanOrEqual, Repository } from 'typeorm';
import { UserWord } from 'src/common/core/entitys/user-word.entity';
import { User } from 'src/common/core/entitys/user.entity';
import { CreateUserWordDto, UpdateUserWordDto } from './dto';

/** Mening so'zlarim — chegaralar va SRS */
export const USER_WORDS_RULES = {
  /** Bir foydalanuvchi kuniga shuncha so'z qo'sha oladi */
  dailyLimit: 500,
  dailyLimitGuest: 50,
  /** Umumiy chegara */
  totalLimit: 10_000,
  totalLimitGuest: 2_000,
  /** Bitta bulk so'rovda ko'pi bilan */
  bulkMax: 200,
  /** SRS oraliqlari (kun) — level 0..5 */
  srsDaysByLevel: [0, 1, 3, 7, 14, 30, 60],
};

export interface UserWordView {
  id: string;
  en: string;
  uz: string;
  example: string | null;
  srsLevel: number;
  srsDueAt: Date;
  createdAt: Date;
}

/** `en` ni normalize qiladi — lowercase, trim, oxiridagi tinish belgilari olib tashlanadi */
export function normalizeEn(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:"']+$/g, '')
    .replace(/\s+/g, ' ');
}

@Injectable()
export class UserWordsService {
  constructor(
    @InjectRepository(UserWord) private readonly repo: Repository<UserWord>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
  ) {}

  private view(w: UserWord): UserWordView {
    return {
      id: w.id,
      en: w.en,
      uz: w.uz,
      example: w.example,
      srsLevel: w.srsLevel,
      srsDueAt: w.srsDueAt,
      createdAt: w.createdAt,
    };
  }

  private async getUser(userId: string): Promise<User> {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('Foydalanuvchi topilmadi');
    return user;
  }

  private dailyLimit(user: User): number {
    return user.isGuest ? USER_WORDS_RULES.dailyLimitGuest : USER_WORDS_RULES.dailyLimit;
  }

  private totalLimit(user: User): number {
    return user.isGuest ? USER_WORDS_RULES.totalLimitGuest : USER_WORDS_RULES.totalLimit;
  }

  private async checkLimits(user: User, addCount: number): Promise<void> {
    const totalLimit = this.totalLimit(user);
    const total = await this.repo.count({ where: { userId: user.id } });
    if (total + addCount > totalLimit) {
      throw new ForbiddenException(
        `Umumiy chegaraga yetdingiz (${totalLimit} so'z). Ba'zilarini o'chiring.`,
      );
    }
    const dailyLimit = this.dailyLimit(user);
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    const today = await this.repo.count({
      where: { userId: user.id, createdAt: Between(since, new Date()) as any },
    });
    if (today + addCount > dailyLimit) {
      throw new ForbiddenException(
        `Bugungi chegara (${dailyLimit} so'z). Ertaga davom eting.`,
      );
    }
  }

  /** GET /user-words?q=&offset=0&limit=50 */
  async list(userId: string, opts: { q?: string; offset?: number; limit?: number }) {
    const limit = Math.min(Math.max(opts.limit || 50, 1), 200);
    const offset = Math.max(opts.offset || 0, 0);
    const where: any = { userId };
    if (opts.q && opts.q.trim().length > 0) {
      const q = opts.q.trim();
      where.en = ILike(`%${q}%`);
    }
    const [rows, total] = await this.repo.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      skip: offset,
      take: limit,
    });
    return { items: rows.map((r) => this.view(r)), total, offset, limit };
  }

  /** GET /user-words/stats */
  async stats(userId: string) {
    const [total, learning, mastered, dueToday] = await Promise.all([
      this.repo.count({ where: { userId } }),
      this.repo.count({ where: { userId, srsLevel: Between(1, 2) as any } }),
      this.repo.count({ where: { userId, srsLevel: Between(3, 6) as any } }),
      this.repo.count({ where: { userId, srsDueAt: LessThanOrEqual(new Date()) } }),
    ]);
    return { total, learning, mastered, dueToday };
  }

  /** GET /user-words/review?limit=20 — SRS lentasi */
  async review(userId: string, limit = 20) {
    const items = await this.repo.find({
      where: { userId, srsDueAt: LessThanOrEqual(new Date()) },
      order: { srsDueAt: 'ASC' },
      take: Math.min(Math.max(limit, 1), 50),
    });
    return items.map((r) => this.view(r));
  }

  /** POST /user-words — bitta so'z */
  async create(userId: string, dto: CreateUserWordDto): Promise<UserWordView> {
    const user = await this.getUser(userId);
    await this.checkLimits(user, 1);
    const en = normalizeEn(dto.en);
    if (en.length < 1) throw new BadRequestException('Inglizcha so\'z bo\'sh');
    const existing = await this.repo.findOne({ where: { userId, en } });
    if (existing) {
      throw new BadRequestException(`"${en}" allaqachon lug'atingizda bor`);
    }
    const row = this.repo.create({
      userId,
      en,
      uz: dto.uz.trim(),
      example: dto.example?.trim() || null,
      srsLevel: 0,
      srsDueAt: new Date(),
    });
    const saved = await this.repo.save(row);
    return this.view(saved);
  }

  /** POST /user-words/bulk — ro'yxat; takrorlarni o'tkazib yuboradi */
  async bulkCreate(userId: string, items: CreateUserWordDto[]) {
    const user = await this.getUser(userId);
    if (items.length > USER_WORDS_RULES.bulkMax) {
      throw new BadRequestException(
        `Bir martada ko'pi bilan ${USER_WORDS_RULES.bulkMax} so'z`,
      );
    }
    // Noyob qilib olib, mavjudlarini filtrlaymiz
    const normalized = items
      .map((i) => ({
        en: normalizeEn(i.en),
        uz: i.uz.trim(),
        example: i.example?.trim() || null,
      }))
      .filter((i) => i.en.length > 0 && i.uz.length > 0);
    const uniq = new Map<string, typeof normalized[number]>();
    for (const i of normalized) if (!uniq.has(i.en)) uniq.set(i.en, i);
    const unique = [...uniq.values()];
    if (unique.length === 0) {
      return { added: 0, skipped: items.length, duplicates: [] as string[] };
    }
    const ens = unique.map((i) => i.en);
    const existing = await this.repo
      .createQueryBuilder('w')
      .select('w.en')
      .where('w.userId = :userId', { userId })
      .andWhere('w.en IN (:...ens)', { ens })
      .getMany();
    const existingSet = new Set(existing.map((e) => e.en));
    const fresh = unique.filter((i) => !existingSet.has(i.en));
    await this.checkLimits(user, fresh.length);
    if (fresh.length === 0) {
      return {
        added: 0,
        skipped: items.length,
        duplicates: unique.filter((i) => existingSet.has(i.en)).map((i) => i.en),
      };
    }
    const rows = fresh.map((i) =>
      this.repo.create({
        userId,
        en: i.en,
        uz: i.uz,
        example: i.example,
        srsLevel: 0,
        srsDueAt: new Date(),
      }),
    );
    await this.repo.save(rows);
    return {
      added: fresh.length,
      skipped: items.length - fresh.length,
      duplicates: unique.filter((i) => existingSet.has(i.en)).map((i) => i.en),
    };
  }

  /** PUT /user-words/:id — faqat tarjima va misolni tahrirlash */
  async update(userId: string, id: string, dto: UpdateUserWordDto): Promise<UserWordView> {
    const row = await this.repo.findOne({ where: { id, userId } });
    if (!row) throw new NotFoundException('So\'z topilmadi');
    row.uz = dto.uz.trim();
    row.example = dto.example?.trim() || null;
    const saved = await this.repo.save(row);
    return this.view(saved);
  }

  /** DELETE /user-words/:id */
  async remove(userId: string, id: string): Promise<{ ok: true }> {
    const res = await this.repo.delete({ id, userId });
    if (!res.affected) throw new NotFoundException('So\'z topilmadi');
    return { ok: true };
  }

  /** POST /user-words/:id/review — SRS yangilash */
  async review1(userId: string, id: string, correct: boolean): Promise<UserWordView> {
    const row = await this.repo.findOne({ where: { id, userId } });
    if (!row) throw new NotFoundException('So\'z topilmadi');
    const now = new Date();
    if (correct) {
      row.srsLevel = Math.min(row.srsLevel + 1, USER_WORDS_RULES.srsDaysByLevel.length - 1);
    } else {
      row.srsLevel = 0;
    }
    const days = USER_WORDS_RULES.srsDaysByLevel[row.srsLevel] ?? 1;
    const next = new Date(now);
    next.setDate(next.getDate() + Math.max(days, 1));
    row.srsDueAt = next;
    row.lastReviewedAt = now;
    const saved = await this.repo.save(row);
    return this.view(saved);
  }

  /** Teacher paneli uchun */
  async listByUser(teacherStudentId: string, opts: { offset?: number; limit?: number }) {
    return this.list(teacherStudentId, opts);
  }
}
