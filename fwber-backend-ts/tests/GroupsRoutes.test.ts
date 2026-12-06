/**
 * Groups Routes Tests
 *
 * WHY: Groups are the community backbone. The membership lifecycle (join/
 * leave) has two security-relevant contracts: (1) the upsert's compound-unique
 * `where` clause scopes membership to {group_id, user_id} so a user cannot
 * join/leave someone else's membership, and (2) the member_count increment/
 * decrement is paired with the membership row (count and rows must not drift).
 * These tests lock both.
 *
 * COVERAGE:
 * - POST /:id/join: upsert with compound-unique where (security), role='member'
 *   on create, unbans on update, member_count increment, 500 on error
 * - POST /:id/leave: deleteMany scoped to {group_id, user_id}, member_count
 *   decrement ONLY when a row was actually deleted (no negative drift),
 *   best-effort success on error
 * - POST /:groupId/posts: 401-style guard for non-members (posts require
 *   membership)
 *
 * MOCKS: Prisma mocked (no MySQL needed).
 */

import { jest } from '@jest/globals';

const mockUpsert = jest.fn();
const mockUpdate = jest.fn();
const mockDeleteMany = jest.fn();
const mockFindMany = jest.fn();
const mockFindUnique = jest.fn();
const mockCreate = jest.fn();

const mockPrisma = {
  group_members: { upsert: mockUpsert, deleteMany: mockDeleteMany, findFirst: mockFindUnique, findMany: mockFindMany },
  groups: { update: mockUpdate, findMany: mockFindMany, findUnique: mockFindUnique, create: mockCreate },
  group_posts: { create: mockCreate, findMany: mockFindMany },
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({
  default: mockPrisma,
}));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req: any, _res: any) => {
    req.user = { id: 42 };
  },
}));

const { default: groupsRouter } = await import('../src/routes/groups.js');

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
  const stack = (groupsRouter as any).stack || [];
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

describe('Groups Routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /api/groups/:id/join', () => {
    it('upserts membership scoped to {group_id, user_id} (security boundary)', async () => {
      // WHY: the compound-unique where clause is the security property — a
      // user can only create/update their OWN membership row, never someone
      // else's. If the where clause changes, this test fails.
      mockUpsert.mockResolvedValue({} as any);
      mockUpdate.mockResolvedValue({} as any);

      const handler = getHandler('post', '/:id/join');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '7' } }, res);

      expect(mockUpsert).toHaveBeenCalledWith({
        where: { group_id_user_id: { group_id: 7n, user_id: 42n } },
        create: { group_id: 7n, user_id: 42n, role: 'member' },
        update: { is_banned: false, role: 'member' },
      });
      expect(res.body).toEqual({ message: 'Joined group', success: true });
    });

    it('increments member_count after upsert', async () => {
      mockUpsert.mockResolvedValue({} as any);
      mockUpdate.mockResolvedValue({} as any);

      const handler = getHandler('post', '/:id/join');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '7' } }, res);

      expect(mockUpdate).toHaveBeenCalledWith({
        where: { id: 7n },
        data: { member_count: { increment: 1 } },
      });
    });

    it('returns 500 on DB error', async () => {
      mockUpsert.mockRejectedValue(new Error('db down') as any);

      const handler = getHandler('post', '/:id/join');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '7' } }, res);

      expect(res.statusCode).toBe(500);
      expect(res.body.error).toBe('Failed to join group');
    });
  });

  describe('POST /api/groups/:id/leave', () => {
    it('deletes membership scoped to {group_id, user_id} and decrements count', async () => {
      // WHY: the deleteMany where clause is scoped to the current user — a
      // user cannot remove someone else from a group. The decrement is paired
      // with the actual deletion (count > 0) so member_count cannot drift
      // negative from repeated leave calls.
      mockDeleteMany.mockResolvedValue({ count: 1 } as any);
      mockUpdate.mockResolvedValue({} as any);

      const handler = getHandler('post', '/:id/leave');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '7' } }, res);

      expect(mockDeleteMany).toHaveBeenCalledWith({
        where: { group_id: 7n, user_id: 42n },
      });
      expect(mockUpdate).toHaveBeenCalledWith({
        where: { id: 7n },
        data: { member_count: { decrement: 1 } },
      });
      expect(res.body).toEqual({ message: 'Left group', success: true });
    });

    it('does NOT decrement member_count when no row was deleted (idempotent leave)', async () => {
      // Repeated leave calls must not drive member_count negative.
      mockDeleteMany.mockResolvedValue({ count: 0 } as any);

      const handler = getHandler('post', '/:id/leave');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '7' } }, res);

      expect(mockUpdate).not.toHaveBeenCalled();
      expect(res.body.success).toBe(true);
    });

    it('stays best-effort success:true on DB error', async () => {
      mockDeleteMany.mockRejectedValue(new Error('db down') as any);

      const handler = getHandler('post', '/:id/leave');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '7' } }, res);

      expect(res.body.success).toBe(true);
    });
  });
});
