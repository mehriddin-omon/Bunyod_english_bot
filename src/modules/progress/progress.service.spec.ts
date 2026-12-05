import { ConflictException } from '@nestjs/common';
import { ProgressService, SECTIONS_NOT_PASSED_CODE } from './progress.service';

/** 85% SHARTI serverda: ishlangan va o'tmagan bo'lim darsni yakunlatmaydi */
describe('ProgressService.assertSectionsPassed', () => {
  const make = (sections: { label: string; completed: boolean; note?: string }[]) => {
    const lessons = { getLesson: jest.fn(async () => ({ sections })) };
    const svc = new ProgressService(
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, lessons as any,
    );
    return (svc as any).assertSectionsPassed('u', 'l') as Promise<void>;
  };

  it("hammasi o'tgan yoki hali ishlanmagan bo'lim — o'tkazadi", async () => {
    await expect(make([{ label: 'Grammar', completed: true }, { label: 'Reading', completed: false }])).resolves.toBeUndefined();
  });

  it("ishlangan, lekin 85% ga yetmagan bo'lim — 409 SECTIONS_NOT_PASSED", async () => {
    const p = make([
      { label: 'Grammar', completed: true },
      { label: 'Reading', completed: false, note: "Natija 0% · o'tish uchun 85% kerak" },
    ]);
    await expect(p).rejects.toBeInstanceOf(ConflictException);
    await p.catch((e: ConflictException) => {
      expect((e.getResponse() as any).code).toBe(SECTIONS_NOT_PASSED_CODE);
      expect((e.getResponse() as any).message).toContain('Reading');
    });
  });
});
