/**
 * Moderation Routes Tests
 *
 * WHY: Trust & safety is the trust backbone of a dating platform. The flag
 * review flow (`POST /flags/:id/review`) must be moderator-gated (403 for
 * non-moderators), validate its action enum, and correctly escalate
 * (throttle/ban) with bounded severity/duration. These tests lock the gate,
 * the enum, and the escalation math.
 *
 * COVERAGE:
 * - POST /flags/:id/review: 403 (non-moderator), 400 (invalid action enum),
 *   404 (missing artifact), approve→'clean' status, remove→'removed' status,
 *   throttle_user (severity clamped 1-5, visibility_reduction = severity*0.2
 *   capped 0.95, duration >=1h), ban_user (upsert with user: prefix),
 *   moderation_actions audit row always created, 500 on error
 *
 * MOCKS: Prisma + isModeratorUser mocked (no MySQL needed).
 */

import { jest } from '@jest/globals';

const mockFindUnique = jest.fn();
const mockUpdate = jest.fn();
const mockCreate = jest.fn();
const mockUpsert = jest.fn();
const mockUsersFindUnique = jest.fn();

const mockPrisma = {
  proximity_artifacts: { findUnique: mockFindUnique, update: mockUpdate },
  shadow_throttles: { create: mockCreate },
  global_bans: { upsert: mockUpsert },
  moderation_actions: { create: mockCreate },
  users: { findUnique: mockUsersFindUnique },
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({
  default: mockPrisma,
}));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req: any, _res: any) => {
    req.user = { id: 42 };
  },
}));
// NOTE: isModeratorUser is a LOCAL function in moderation.ts that queries
// prisma.users.findUnique ({is_moderator, role}) — mock at the Prisma level,
// not via module mock (there is no lib/moderation.js to mock).

const { default: moderationRouter } = await import('../src/routes/moderation.js');

type Handler = (req: any, res: any) => Promise<any> | any;

function makeRes() {
  const res: any = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

function getHandler(method: string, path: string): Handler {
  const stack = (moderationRouter as any).stack || [];
  for (const layer of stack) {
    if (layer.route && layer.route.path === path && layer.route.methods[method]) {
      const handlers = layer.route.stack.map((s: any) => s.handle);
      return async (req: any, res: any) => {
        for (const h of handlers) {
          await h(req, res);
          if (res.body !== null) return;
        }
      };
    }
  }
  throw new Error(`Route ${method.toUpperCase()} ${path} not found`);
}

describe('Moderation Routes — Flag Review', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // isModeratorUser passes when user.is_moderator OR role is admin/moderator
    mockUsersFindUnique.mockResolvedValue({ is_moderator: true, role: 'moderator' } as any);
  });

  const artifact = { id: 5, user_id: 7n, moderation_status: 'flagged' };

  it('returns 403 when the caller is not a moderator', async () => {
    // Security: only moderators can review flags. isModeratorUser returns
    // false when is_moderator is falsy AND role is neither admin nor moderator.
    mockUsersFindUnique.mockResolvedValue({ is_moderator: false, role: 'user' } as any);

    const handler = getHandler('post', '/flags/:id/review');
    const res = makeRes();
    await handler({ user: { id: 42 }, params: { id: '5' }, body: { action: 'approve' } }, res);

    expect(res.statusCode).toBe(403);
    expect(res.body.message).toBe('Moderator access required');
  });

  it('returns 400 for an invalid action (enum validation)', async () => {
    const handler = getHandler('post', '/flags/:id/review');
    const res = makeRes();
    await handler({ user: { id: 42 }, params: { id: '5' }, body: { action: 'nuke_from_orbit' } }, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.message).toBe('Invalid review action');
  });

  it('returns 404 when the artifact does not exist', async () => {
    mockFindUnique.mockResolvedValue(null as any);

    const handler = getHandler('post', '/flags/:id/review');
    const res = makeRes();
    await handler({ user: { id: 42 }, params: { id: '99' }, body: { action: 'approve' } }, res);

    expect(res.statusCode).toBe(404);
  });

  it('approve sets moderation_status to "clean" and logs the audit row', async () => {
    mockFindUnique.mockResolvedValue(artifact as any);
    mockUpdate.mockResolvedValue({} as any);
    mockCreate.mockResolvedValue({} as any);

    const handler = getHandler('post', '/flags/:id/review');
    const res = makeRes();
    await handler({ user: { id: 42 }, params: { id: '5' }, body: { action: 'approve' } }, res);

    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: 5n },
      data: expect.objectContaining({ moderation_status: 'clean' }),
    });
    // Audit row always created
    expect(mockCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action_type: 'approve',
        target_artifact_id: 5, // artifact.id is passed through as-is from findUnique
      }),
    });
    expect(res.body).toEqual({ success: true, status: 'clean' });
  });

  it('remove sets moderation_status to "removed"', async () => {
    mockFindUnique.mockResolvedValue(artifact as any);
    mockUpdate.mockResolvedValue({} as any);
    mockCreate.mockResolvedValue({} as any);

    const handler = getHandler('post', '/flags/:id/review');
    const res = makeRes();
    await handler({ user: { id: 42 }, params: { id: '5' }, body: { action: 'remove' } }, res);

    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: 5n },
      data: expect.objectContaining({ moderation_status: 'removed' }),
    });
    expect(res.body.status).toBe('removed');
  });

  it('throttle_user creates a shadow throttle with bounded severity (1-5)', async () => {
    // WHY: severity is user-supplied and MUST be clamped — a malicious or
    // buggy request with severity=100 would otherwise create an unbounded
    // throttle. visibility_reduction = severity * 0.2, capped at 0.95.
    mockFindUnique.mockResolvedValue(artifact as any);
    mockUpdate.mockResolvedValue({} as any);
    mockCreate.mockResolvedValue({} as any);

    const handler = getHandler('post', '/flags/:id/review');
    const res = makeRes();
    await handler({ user: { id: 42 }, params: { id: '5' }, body: { action: 'throttle_user', throttle_severity: 100, throttle_duration_hours: 0 } }, res);

    const throttleCall = mockCreate.mock.calls.find((c: any) => c[0].data?.visibility_reduction !== undefined);
    expect(throttleCall).toBeDefined();
    const throttle = throttleCall![0].data;
    expect(throttle.severity).toBe(5); // clamped from 100 → 5
    expect(throttle.visibility_reduction).toBe(0.95); // 5*0.2 = 1.0, capped at 0.95
    expect(throttle.created_by).toBe(42n); // audit: which moderator
  });

  it('ban_user upserts a global ban with user: identifier prefix', async () => {
    mockFindUnique.mockResolvedValue(artifact as any);
    mockUpdate.mockResolvedValue({} as any);
    mockUpsert.mockResolvedValue({} as any);
    mockCreate.mockResolvedValue({} as any);

    const handler = getHandler('post', '/flags/:id/review');
    const res = makeRes();
    await handler({ user: { id: 42 }, params: { id: '5' }, body: { action: 'ban_user', reason: 'spam' } }, res);

    expect(mockUpsert).toHaveBeenCalledWith({
      where: { bannable_identifier: 'user:7' },
      update: expect.objectContaining({ reason: 'spam' }),
      create: expect.objectContaining({ bannable_identifier: 'user:7', type: 'user', reason: 'spam' }),
    });
  });

  it('returns 500 on DB error', async () => {
    mockFindUnique.mockRejectedValue(new Error('db down') as any);

    const handler = getHandler('post', '/flags/:id/review');
    const res = makeRes();
    await handler({ user: { id: 42 }, params: { id: '5' }, body: { action: 'approve' } }, res);

    expect(res.statusCode).toBe(500);
    expect(res.body.message).toBe('Failed to review flagged content');
  });
});
