import request from 'supertest';
import { jest } from '@jest/globals';
import express from 'express';

// Achievement trigger audit (v2.3.126): metric-producing routes must
// fire checkAndUnlockAchievements on success. Production proved the
// matching path via the battery; these tests pin the trigger calls so
// a future refactor cannot silently unwire them again.

(BigInt.prototype as any).toJSON = function () { return Number(this); };

const unlockSpy = jest.fn(async () => [] as string[]);

jest.unstable_mockModule('../src/lib/achievements.js', () => ({
  checkAndUnlockAchievements: unlockSpy,
}));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req: any, _res: any, next: any) => { req.user = { id: 7 }; next(); },
}));

const mockPrisma: any = {
  user_matching_answers: {
    upsert: jest.fn(async () => ({ id: 55n })),
  },
  users: {
    update: jest.fn(async () => ({})),
    findUnique: jest.fn(async () => ({ id: 7n, email: 'a@b.c', email_verified_at: null })),
  },
};
jest.unstable_mockModule('../src/lib/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../src/lib/verification-store.js', () => ({
  createVerificationToken: jest.fn(async () => 'tok'),
  consumeVerificationToken: jest.fn(async () => ({ userId: 7n })),
}));
jest.unstable_mockModule('../src/lib/email.js', () => ({
  sendVerificationEmail: jest.fn(async () => {}),
}));

const { default: matchingRoutes } = await import('../src/routes/matching.js');
const { default: emailRoutes } = await import('../src/routes/email.js');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/matching', matchingRoutes);
  app.use('/api/email', emailRoutes);
  return app;
}

describe('achievement unlock triggers', () => {
  beforeEach(() => { unlockSpy.mockClear(); });

  it('POST /matching/answer fires the unlock check for the answering user', async () => {
    const res = await request(buildApp())
      .post('/api/matching/answer')
      .send({ question_id: 3, chosen_option_id: 9, importance: 1 });
    expect(res.status).toBe(200);
    expect(unlockSpy).toHaveBeenCalledWith(7n);
  });

  it('POST /email/verify fires the unlock check for the verified user', async () => {
    const res = await request(buildApp())
      .post('/api/email/verify')
      .send({ token: 'tok' });
    expect(res.status).toBe(200);
    expect(unlockSpy).toHaveBeenCalledWith(7n);
  });
});
