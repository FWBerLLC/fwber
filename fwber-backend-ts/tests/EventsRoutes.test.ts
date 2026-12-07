/**
 * Events Routes Tests
 *
 * WHY: Events are the community gathering layer. The RSVP lifecycle has two
 * contracts worth locking: (1) the status enum validation (attending/maybe/
 * declined only), and (2) the upsert-vs-create split — the route explicitly
 * avoids Prisma's upsert due to a manual-map unique-constraint limitation,
 * using findFirst→update/create instead. These tests pin that behavior.
 *
 * COVERAGE:
 * - POST /:id/rsvp: 404 (missing event), 400 (invalid status enum), create
 *   path (no existing RSVP), update path (existing RSVP), 500 on error
 * - DELETE /:id/rsvp: deleteMany scoped to {event_id, user_id} (security —
 *   cannot remove someone else's RSVP), best-effort success on error
 *
 * MOCKS: Prisma mocked (no MySQL needed).
 */

import { jest } from '@jest/globals';

const mockFindUnique = jest.fn();
const mockFindFirst = jest.fn();
const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockDeleteMany = jest.fn();

const mockPrisma = {
  events: { findUnique: mockFindUnique },
  event_attendees: {
    findFirst: mockFindFirst,
    create: mockCreate,
    update: mockUpdate,
    deleteMany: mockDeleteMany,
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

const { default: eventsRouter } = await import('../src/routes/events.js');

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
  const stack = (eventsRouter as any).stack || [];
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

describe('Events Routes — RSVP Lifecycle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /api/events/:id/rsvp', () => {
    const event = { id: 5, title: 'Test Event' };

    it('returns 404 when the event does not exist', async () => {
      mockFindUnique.mockResolvedValue(null as any);

      const handler = getHandler('post', '/:id/rsvp');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '99' }, body: {} }, res);

      expect(res.statusCode).toBe(404);
      expect(res.body.error).toBe('Event not found');
    });

    it('returns 400 for an invalid RSVP status (enum validation)', async () => {
      // WHY: the status enum is user-supplied and must be validated — only
      // attending/maybe/declined are valid. Prevents arbitrary strings from
      // leaking into the event_attendees.status column.
      mockFindUnique.mockResolvedValue(event as any);

      const handler = getHandler('post', '/:id/rsvp');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' }, body: { status: 'maybe_sure_why_not' } }, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.error).toBe('Invalid RSVP status');
    });

    it('creates a new RSVP when none exists (findFirst → create path)', async () => {
      // WHY: the route deliberately avoids Prisma's upsert (manual-map unique
      // constraint limitation) and uses findFirst → update/create instead.
      // This test pins the create branch.
      mockFindUnique.mockResolvedValue(event as any);
      mockFindFirst.mockResolvedValue(null as any);
      mockCreate.mockResolvedValue({} as any);

      const handler = getHandler('post', '/:id/rsvp');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' }, body: { status: 'attending' } }, res);

      expect(mockCreate).toHaveBeenCalledWith({
        data: { event_id: 5n, user_id: 42n, status: 'attending' },
      });
      expect(mockUpdate).not.toHaveBeenCalled();
      expect(res.body).toEqual({ message: 'RSVP updated', status: 'attending' });
    });

    it('updates an existing RSVP (findFirst → update path)', async () => {
      mockFindUnique.mockResolvedValue(event as any);
      mockFindFirst.mockResolvedValue({ id: 10, status: 'maybe' } as any);
      mockUpdate.mockResolvedValue({} as any);

      const handler = getHandler('post', '/:id/rsvp');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' }, body: { status: 'declined' } }, res);

      expect(mockUpdate).toHaveBeenCalledWith({
        where: { id: 10 },
        data: { status: 'declined' },
      });
      expect(mockCreate).not.toHaveBeenCalled();
    });

    it('defaults to "attending" when no status is provided', async () => {
      mockFindUnique.mockResolvedValue(event as any);
      mockFindFirst.mockResolvedValue(null as any);
      mockCreate.mockResolvedValue({} as any);

      const handler = getHandler('post', '/:id/rsvp');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' }, body: {} }, res);

      expect(res.body.status).toBe('attending');
    });

    it('returns 500 on DB error', async () => {
      mockFindUnique.mockRejectedValue(new Error('db down') as any);

      const handler = getHandler('post', '/:id/rsvp');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' }, body: {} }, res);

      expect(res.statusCode).toBe(500);
      expect(res.body.error).toBe('Failed to RSVP');
    });
  });

  describe('DELETE /api/events/:id/rsvp', () => {
    it('deletes RSVP scoped to {event_id, user_id} (security boundary)', async () => {
      // A user can only remove their OWN RSVP, never someone else's.
      mockDeleteMany.mockResolvedValue({ count: 1 } as any);

      const handler = getHandler('delete', '/:id/rsvp');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' } }, res);

      expect(mockDeleteMany).toHaveBeenCalledWith({
        where: { event_id: 5n, user_id: 42n },
      });
      expect(res.body).toEqual({ message: 'RSVP removed', status: 'not_attending' });
    });

    it('stays best-effort success on DB error', async () => {
      mockDeleteMany.mockRejectedValue(new Error('db down') as any);

      const handler = getHandler('delete', '/:id/rsvp');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' } }, res);

      expect(res.body.status).toBe('not_attending');
    });
  });
});
