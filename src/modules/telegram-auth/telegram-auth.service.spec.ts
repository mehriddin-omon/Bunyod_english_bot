import { join } from 'path';
import { DataSource } from 'typeorm';
import { User } from 'src/common/core/entitys/user.entity';
import { canonicalPhone, normalizeTgPhone, phoneLookupQuery } from './telegram-auth.service';

describe('Telegram kirish — telefon raqami', () => {
  it('har xil formatdagi raqam bir xil shaklga keladi', () => {
    const same = [
      '+998901234567',
      '998901234567',
      '+998 (90) 123-45-67',
      '90 123 45 67',
      '901234567',
      '8 90 123 45 67',
    ];
    for (const raw of same) expect(canonicalPhone(raw)).toBe('998901234567');
    expect(canonicalPhone(null)).toBe('');
    // Chet el raqami tegilmaydi
    expect(canonicalPhone('+7 916 123 45 67')).toBe('79161234567');
  });

  it("Telegram kontakti +998... ko'rinishida saqlanadi", () => {
    expect(normalizeTgPhone('998901234567')).toBe('+998901234567');
    expect(normalizeTgPhone('+998901234567')).toBe('+998901234567');
  });

  it("qidiruv so'rovi ustun nomlari bilan quriladi (bazaga ulanmasdan)", async () => {
    const ds = new DataSource({
      type: 'postgres',
      entities: [join(__dirname, '../../common/core/entitys/*.entity.{ts,js}')],
    });
    // Faqat metadata — ulanish ochilmaydi
    await (ds as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
    const sql = phoneLookupQuery(ds.getRepository(User), '998901234567').getQuery();
    expect(sql).toContain(`"u"."phone_number"`);
    expect(sql).toContain(`"u"."telegram_id" IS NULL`);
    expect(sql).toContain(`"u"."is_guest" = false`);
    expect(sql).toContain(`"u"."last_seen_at" DESC NULLS LAST`);
    expect(sql).not.toMatch(/u\.(phoneNumber|telegramId|isActive|lastSeenAt|createdAt)\b/);
  });
});
