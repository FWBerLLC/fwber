/**
 * Messages Routes Tests
 *
 * WHY: Messaging is the core of a dating platform — conversations, read
 * receipts, and translation are the highest-traffic routes. These tests lock
 * the contracts that the 2026-12-06 code-quality pass touched (removed dead
 * duplicate /mark-all-read/:id registration, fixed 4 silent catch blocks).
 *
 * COVERAGE:
 * - POST /mark-all-read/:id: marks messages read scoped to {sender, receiver}
 *   (the security property — cannot mark another pair's messages), returns
 *   marked_count, best-effort success on DB error
 * - POST /read: marks a specific message read, idempotent success on error
 * - POST /translate: 400 (missing text), fallback to bracketed original when
 *   the AI translator fails (must never return empty), 200 happy path
 * - POST /mark-all-read/:id registered ONCE (regression guard for the
 *   duplicate-registration bug found this session)
 *
 * MOCKS: Prisma + AI text generation mocked (no MySQL/Ollama needed), using
 * the same minimal Express-router harness as EmailRoutes/NotificationsRoutes.
 */

import { jest } from '@jest/globals';

const mockUpdateMany = jest.fn();
const mockFindMany = jest.fn();
const mockGenerateText = jest.fn();

const mockPrisma = {
  messages: {
    updateMany: mockUpdateMany,
    findMany: mockFindMany,
  },
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({
  default: mockPrisma,
}));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  // Seeds req.user and returns — the harness chains handlers without
  // Express `next`, so the mock must NOT call next().
  authenticate: (req: any, _res: any) => {
    req.user = { id: 42 };
  },
}));
jest.unstable_mockModule('../src/lib/wingman-ai.js', () => ({
  generateText: mockGenerateText,
}));

const { default: messagesRouter } = await import('../src/routes/messages.js');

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

/** Extract a route handler from the Express Router stack by method + path. */
function getHandler(method: string, path: string): Handler {
  const stack = (messagesRouter as any).stack || [];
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

/** Count how many times a route is registered (regression guard). */
function countRegistrations(method: string, path: string): number {
  const stack = (messagesRouter as any).stack || [];
  return stack.filter(
    (l: any) => l.route && l.route.path === path && l.route.methods[method]
  ).length;
}

describe('Messages Routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('route registration integrity', () => {
    it('registers POST /mark-all-read/:id exactly once (duplicate-registration regression)', async () => {
      // WHY: this session found the handler registered twice — Express matched
      // the first and the second was dead code. If a future merge reintroduces
      // a duplicate, this guard catches it immediately.
      expect(countRegistrations('post', '/mark-all-read/:id')).toBe(1);
    });
  });

  describe('POST /api/messages/mark-all-read/:id', () => {
    it('marks messages read scoped to sender/receiver pair and returns count', async () => {
      mockUpdateMany.mockResolvedValue({ count: 5 } as any);

      const handler = getHandler('post', '/mark-all-read/:id');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '7' } }, res);

      // The where clause must scope to BOTH parties — a user cannot mark
      // another conversation's messages read.
      expect(mockUpdateMany).toHaveBeenCalledWith({
        where: { sender_id: 7n, receiver_id: 42n, is_read: false },
        data: { is_read: true, read_at: expect.any(Date) },
      });
      expect(res.body).toEqual({ success: true, marked_count: 5 });
    });

    it('returns best-effort success with count 0 on DB error', async () => {
      // Read receipts are best-effort: a transient DB blip must not surface
      // as a user-facing error (contract established in the quality pass).
      mockUpdateMany.mockRejectedValue(new Error('db down') as any);

      const handler = getHandler('post', '/mark-all-read/:id');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '7' } }, res);

      expect(res.body).toEqual({ success: true, marked_count: 0 });
    });
  });

  describe('POST /api/messages/read', () => {
    it('marks a specific message read scoped to the receiver', async () => {
      mockUpdateMany.mockResolvedValue({ count: 1 } as any);

      const handler = getHandler('post', '/read');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { message_id: 99 } }, res);

      expect(mockUpdateMany).toHaveBeenCalledWith({
        where: { id: 99n, receiver_id: 42n },
        data: { is_read: true, read_at: expect.any(Date) },
      });
      expect(res.body).toEqual({ success: true });
    });

    it('stays idempotent (success:true) on DB error', async () => {
      mockUpdateMany.mockRejectedValue(new Error('db down') as any);

      const handler = getHandler('post', '/read');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { message_id: 99 } }, res);

      expect(res.body).toEqual({ success: true });
    });
  });

  describe('POST /api/messages/translate', () => {
    it('returns 400 when text is missing', async () => {
      const handler = getHandler('post', '/translate');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: {} }, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.error).toMatch(/text/i);
    });

    it('falls back to bracketed original when the AI translator fails', async () => {
      // WHY: translation is enhancement-only. If Ollama is down, the user must
      // still get a usable response — never an empty string or a 500. The
      // contract is a bracketed language-tagged echo of the original.
      mockGenerateText.mockRejectedValue(new Error('ollama down') as any);

      const handler = getHandler('post', '/translate');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { text: 'Hello', target_language: 'es' } }, res);

      expect(res.statusCode).toBe(200);
      expect(res.body.original).toBe('Hello');
      expect(res.body.translated).toBe('[ES] Hello');
      expect(res.body.target_language).toBe('es');
    });

    it('returns the AI translation on the happy path', async () => {
      mockGenerateText.mockResolvedValue('Hola' as any);

      const handler = getHandler('post', '/translate');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { text: 'Hello', target_language: 'es' } }, res);

      expect(res.body.translated).toBe('Hola');
      expect(res.body.original).toBe('Hello');
    });
  });
});
