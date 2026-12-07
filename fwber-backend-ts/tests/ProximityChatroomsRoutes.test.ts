/**
 * Proximity Chatrooms Routes Tests
 *
 * WHY: Proximity chatrooms are the location-based chat layer. The join/leave
 * lifecycle has two contracts worth locking: (1) the upsert's compound-unique
 * `where` clause scopes membership to {proximity_chatroom_id, user_id}
 * (security), and (2) join is idempotent (update:{} means re-join is a no-op,
 * not a duplicate row). These tests pin both, plus the members listing shape.
 *
 * COVERAGE:
 * - POST /:id/join: 404 (missing room), upsert scoped to compound-unique
 *   {proximity_chatroom_id, user_id}, role='member' on create, update:{}
 *   (idempotent re-join), graceful success on error
 * - POST /:id/leave: deleteMany scoped to {proximity_chatroom_id, user_id}
 *   (security — cannot remove someone else), graceful success on error
 * - GET /:id/members: maps display_name over name (name fallback),
 *   graceful empty on error
 *
 * MOCKS: Prisma mocked (no MySQL needed).
 */

import { jest } from '@jest/globals';

const mockFindUnique = jest.fn();
const mockUpsert = jest.fn();
const mockDeleteMany = jest.fn();
const mockFindMany = jest.fn();

const mockPrisma = {
  proximity_chatrooms: { findUnique: mockFindUnique },
  proximity_chatroom_members: {
    upsert: mockUpsert,
    deleteMany: mockDeleteMany,
    findMany: mockFindMany,
  },
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({
  default: mockPrisma,
}));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req: any, _res: any) => {
    req.user = { id: 42 };
  },
}));

const { default: chatroomsRouter } = await import('../src/routes/proximity-chatrooms.js');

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
  const stack = (chatroomsRouter as any).stack || [];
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

describe('Proximity Chatrooms Routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /api/proximity-chatrooms/:id/join', () => {
    it('returns 404 when the room does not exist', async () => {
      mockFindUnique.mockResolvedValue(null as any);

      const handler = getHandler('post', '/:id/join');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '99' }, body: {} }, res);

      expect(res.statusCode).toBe(404);
      expect(res.body.message).toBe('Room not found');
    });

    it('upserts membership scoped to {proximity_chatroom_id, user_id} (security)', async () => {
      // A user can only create/update their OWN membership row.
      mockFindUnique.mockResolvedValue({ id: 5 } as any);
      mockUpsert.mockResolvedValue({} as any);

      const handler = getHandler('post', '/:id/join');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' }, body: {} }, res);

      expect(mockUpsert).toHaveBeenCalledWith({
        where: { proximity_chatroom_id_user_id: { proximity_chatroom_id: 5n, user_id: 42n } },
        create: { proximity_chatroom_id: 5n, user_id: 42n, role: 'member' },
        update: {}, // idempotent re-join: no-op update, never duplicates
      });
      expect(res.body.message).toBe('Joined successfully');
    });

    it('stays graceful success on DB error (best-effort join)', async () => {
      mockFindUnique.mockRejectedValue(new Error('db down') as any);

      const handler = getHandler('post', '/:id/join');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' }, body: {} }, res);

      expect(res.body.message).toBe('Joined successfully');
    });
  });

  describe('POST /api/proximity-chatrooms/:id/leave', () => {
    it('deletes membership scoped to {proximity_chatroom_id, user_id} (security)', async () => {
      mockDeleteMany.mockResolvedValue({ count: 1 } as any);

      const handler = getHandler('post', '/:id/leave');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' } }, res);

      expect(mockDeleteMany).toHaveBeenCalledWith({
        where: { proximity_chatroom_id: 5n, user_id: 42n },
      });
      expect(res.body.message).toBe('Left chatroom');
    });

    it('stays graceful success on DB error', async () => {
      mockDeleteMany.mockRejectedValue(new Error('db down') as any);

      const handler = getHandler('post', '/:id/leave');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' } }, res);

      expect(res.body.message).toBe('Left chatroom');
    });
  });

  describe('GET /api/proximity-chatrooms/:id/members', () => {
    it('maps display_name over name with name fallback', async () => {
      mockFindMany.mockResolvedValue([
        { user_id: 1n, role: 'member', users: { name: 'Bob', user_profiles: [{ display_name: 'Bob B', avatar_url: 'a.png' }] } },
        { user_id: 2n, role: 'admin', users: { name: 'Alice', user_profiles: [] } },
      ] as any);

      const handler = getHandler('get', '/:id/members');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' } }, res);

      expect(res.body.members[0].name).toBe('Bob B'); // display_name preferred
      expect(res.body.members[1].name).toBe('Alice'); // fallback to name
      expect(res.body.members[1].avatar_url).toBeNull();
    });

    it('returns graceful empty on DB error', async () => {
      mockFindMany.mockRejectedValue(new Error('db down') as any);

      const handler = getHandler('get', '/:id/members');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' } }, res);

      expect(res.body).toEqual({ members: [] });
    });
  });
});
