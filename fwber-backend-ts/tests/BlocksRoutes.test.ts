/**
 * Blocks Routes Tests
 *
 * WHY: Blocking is the user-safety backbone. `POST /blocks` must validate
 * input (400 for missing/invalid/self), be idempotent (re-blocking returns
 * 'Already blocked' without a duplicate row), and sever ALL connections
 * (friends, friend_requests, matches) so the blocked user disappears
 * completely. These tests lock the validation gates, idempotency, and the
 * connection-severing behavior.
 *
 * COVERAGE:
 * - POST /: 400 (missing user_id), 400 (invalid user_id), 400 (self-block),
 *   idempotent 'Already blocked', happy path (creates block + severs friends/
 *   friend_requests/matches), 500 on error
 * - DELETE /:userId: unblock scoped to {blocker_id, blocked_id}
 *
 * MOCKS: Prisma mocked (no MySQL needed).
 */

import { jest } from '@jest/globals';

const mockFindFirst = jest.fn();
const mockCreate = jest.fn();
const mockDeleteMany = jest.fn();

const mockPrisma = {
  blocks: { findFirst: mockFindFirst, create: mockCreate, deleteMany: mockDeleteMany },
  friends: { deleteMany: mockDeleteMany },
  friend_requests: { deleteMany: mockDeleteMany },
  matches: { deleteMany: mockDeleteMany },
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({
  default: mockPrisma,
}));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req: any, _res: any) => {
    req.user = { id: 42 };
  },
}));

const { default: blocksRouter } = await import('../src/routes/blocks.js');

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
  const stack = (blocksRouter as any).stack || [];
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

describe('Blocks Routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /api/blocks', () => {
    it('returns 400 when user_id is missing', async () => {
      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: {} }, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.error).toMatch(/required/i);
    });

    it('returns 400 for an invalid user_id', async () => {
      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { user_id: 'not-a-number' } }, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.error).toBe('Invalid user_id');
    });

    it('returns 400 on self-block', async () => {
      // WHY: blocking yourself would silently remove your own friendships and
      // matches — the guard prevents accidental self-sabotage.
      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { user_id: '42' } }, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.error).toBe('Cannot block yourself');
    });

    it('is idempotent — re-blocking returns "Already blocked" without a duplicate row', async () => {
      mockFindFirst.mockResolvedValue({ id: 1, blocker_id: 42n, blocked_id: 7n } as any);

      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { user_id: '7' } }, res);

      expect(res.body).toEqual({ message: 'Already blocked', blocked: true });
      expect(mockCreate).not.toHaveBeenCalled(); // no duplicate row
    });

    it('creates the block and severs friends, friend_requests, and matches', async () => {
      // WHY: blocking must sever ALL connection types so the blocked user
      // disappears from the blocker's world. The deletes are independent
      // (each in its own try/catch) so one failing table cannot leave the
      // block half-applied.
      mockFindFirst.mockResolvedValue(null as any);
      mockCreate.mockResolvedValue({} as any);
      mockDeleteMany.mockResolvedValue({ count: 1 } as any);

      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { user_id: '7' } }, res);

      expect(mockCreate).toHaveBeenCalledWith({
        data: { blocker_id: 42n, blocked_id: 7n },
      });
      // 3+ independent deleteMany calls: friends, friend_requests, matches
      expect(mockDeleteMany.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(res.body).toEqual({ message: 'User blocked', blocked: true });
    });

    it('returns 500 on DB error', async () => {
      mockFindFirst.mockRejectedValue(new Error('db down') as any);

      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { user_id: '7' } }, res);

      expect(res.statusCode).toBe(500);
      expect(res.body.error).toBe('Failed to block user');
    });
  });

  describe('DELETE /api/blocks/:userId', () => {
    it('removes the block scoped to {blocker_id, blocked_id}', async () => {
      // A user can only remove their OWN block, never someone else's.
      mockDeleteMany.mockResolvedValue({ count: 1 } as any);

      const handler = getHandler('delete', '/:userId');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { userId: '7' } }, res);

      expect(mockDeleteMany).toHaveBeenCalledWith({
        where: { blocker_id: 42n, blocked_id: 7n },
      });
      expect(res.body.unblocked).toBe(true);
      expect(res.body.message).toBe('User unblocked');
    });
  });
});
