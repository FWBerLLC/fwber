import request from 'supertest';
import { jest } from '@jest/globals';
import express from 'express';

// GET /api/achievements route contract: the handler must pass the
// gamification payload (catalog + progress + xp + level) through
// untouched, and on engine failure serve the small static fallback
// with a computed level instead of a 500.

(BigInt.prototype as any).toJSON = function () { return Number(this); };

const mockProgress = jest.fn(async () => ({
  achievements: [
    { id: 1, slug: 'first_message', name: 'Icebreaker', description: 'Send your first message', icon: '💬', category: 'Conversation', token_reward: 10, earned: true, earned_at: '2026-11-24T00:00:00.000Z', progress: { current: 1, target: 1, pct: 100 } },
    { id: 8, slug: 'chatter_100', name: 'Centurion of Chat', description: 'Send 100 messages', icon: '💯', category: 'Conversation', token_reward: 75, earned: false, earned_at: null, progress: { current: 40, target: 100, pct: 40 } },
  ],
  total: 30,
  earned: 1,
  xp: 10,
  level: { level: 1, title: 'Newcomer', xp: 10, floor_xp: 0, next_level_xp: 40, progress_pct: 25 },
}));

jest.unstable_mockModule('../src/lib/achievements.js', () => ({
  getAchievementProgress: mockProgress,
  computeLevel: (xp: number) => ({ level: 1, title: 'Newcomer', xp, floor_xp: 0, next_level_xp: 40, progress_pct: 0 }),
  ACHIEVEMENT_CATALOG: [],
  checkAndUnlockAchievements: async () => [],
  ensureAchievementCatalog: async () => {},
  getUserStats: async () => ({}),
  LEVEL_THRESHOLDS: [0],
  LEVEL_TITLES: ['Newcomer'],
}));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req: any, _res: any, next: any) => { req.user = { id: 42 }; next(); },
}));

const { default: achievementsRoutes } = await import('../src/routes/achievements.js');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/achievements', achievementsRoutes);
  return app;
}

describe('GET /api/achievements', () => {
  beforeEach(() => { mockProgress.mockClear(); });

  it('serves catalog with progress, xp and level', async () => {
    const res = await request(buildApp()).get('/api/achievements');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(30);
    expect(res.body.earned).toBe(1);
    expect(res.body.xp).toBe(10);
    expect(res.body.level.title).toBe('Newcomer');
    const locked = res.body.achievements.find((a: any) => a.slug === 'chatter_100');
    expect(locked.progress).toEqual({ current: 40, target: 100, pct: 40 });
    expect(locked.category).toBe('Conversation');
    expect(mockProgress).toHaveBeenCalledWith(42n);
  });

  it('falls back to the static trio instead of 500 when the engine throws', async () => {
    mockProgress.mockRejectedValueOnce(new Error('db down'));
    const res = await request(buildApp()).get('/api/achievements');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.achievements[0].slug).toBe('profile_verified');
    expect(res.body.level.level).toBe(1);
  });
});
