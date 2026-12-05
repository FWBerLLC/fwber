import { jest } from '@jest/globals';

// Password policy hardening (2026-12-04): the schema itself + the wiring into
// register and resetPassword. A reset must never weaken an account below policy.
// Mocks before import (house pattern): prisma is mocked first so the module
// chain never touches the database or network.

const mockPrisma: any = {
  users: {
    findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn(),
    update: jest.fn(), count: jest.fn(),
  },
  user_profiles: { create: jest.fn() },
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({
  default: mockPrisma, serialize: (obj: any) => obj, sanitizeUser: (obj: any) => obj,
}));

const { AuthController, passwordPolicy } = await import('../src/controllers/AuthController.js');

const mockRes = () => {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

describe('password policy schema', () => {
  it('rejects passwords under 10 characters', () => {
    expect(passwordPolicy.safeParse('Ab3short').success).toBe(false);
  });
  it('rejects passwords missing a class (no digit)', () => {
    expect(passwordPolicy.safeParse('AllLettersNoDigits').success).toBe(false);
  });
  it('rejects all-lowercase passwords', () => {
    expect(passwordPolicy.safeParse('alllowercase123').success).toBe(false);
  });
  it('accepts a policy-compliant password', () => {
    expect(passwordPolicy.safeParse('GoodPass123').success).toBe(true);
  });
});

describe('policy wiring', () => {
  it('register rejects a weak password with 400 before any service call', async () => {
    const registerUser = jest.fn();
    const controller: any = new AuthController();
    controller.authService = { registerUser };

    const req: any = { body: { name: 'Test User', email: 't@example.com', password: 'weakpass' } };
    const res = mockRes();
    await controller.register(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(registerUser).not.toHaveBeenCalled();
  });

  it('resetPassword rejects a weak password with 400 before executing reset', async () => {
    const executePasswordReset = jest.fn();
    const controller: any = new AuthController();
    controller.authService = { executePasswordReset };

    const req: any = { body: { token: 'some-token', password: 'weakpass' } };
    const res = mockRes();
    await controller.resetPassword(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(executePasswordReset).not.toHaveBeenCalled();
  });
});
