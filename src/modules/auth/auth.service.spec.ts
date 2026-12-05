import { HttpException } from '@nestjs/common';
import { AuthService, GUEST_SIGNUP_CLOSED_CODE, UPGRADE_REQUIRED, isGuestSignupOpen } from './auth.service';

/** Repozitoriylar — chaqirilsa test yiqilsin (yopiq rejimda bazaga tegilmasligi kerak) */
const untouched = () =>
  new Proxy({}, { get: () => () => { throw new Error('bazaga murojaat bo\'lmasligi kerak'); } }) as any;

describe('Mehmon akkaunt (POST /auth/guest) yopiq', () => {
  const saved = process.env.AUTH_GUEST_SIGNUP;
  afterEach(() => {
    if (saved === undefined) delete process.env.AUTH_GUEST_SIGNUP;
    else process.env.AUTH_GUEST_SIGNUP = saved;
  });

  it("standart holatda yopiq, faqat AUTH_GUEST_SIGNUP=open ochadi", () => {
    expect(isGuestSignupOpen({})).toBe(false);
    expect(isGuestSignupOpen({ AUTH_GUEST_SIGNUP: 'false' })).toBe(false);
    expect(isGuestSignupOpen({ AUTH_GUEST_SIGNUP: ' Open \r' })).toBe(true);
  });

  it('426 + GUEST_SIGNUP_CLOSED qaytaradi va akkaunt ochmaydi', async () => {
    delete process.env.AUTH_GUEST_SIGNUP;
    const svc = new AuthService(untouched(), untouched(), untouched(), untouched());
    const err = await svc.createGuest('1.2.3.4').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    const http = err as HttpException;
    expect(http.getStatus()).toBe(UPGRADE_REQUIRED);
    const body = http.getResponse() as { message: string; code: string };
    expect(body.code).toBe(GUEST_SIGNUP_CLOSED_CODE);
    expect(body.message).toMatch(/yangi versiya/);
  });
});
