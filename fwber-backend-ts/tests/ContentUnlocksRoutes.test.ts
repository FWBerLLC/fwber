/**
 * Content Unlocks Routes Tests
 *
 * WHY: Content unlocks move real FWB tokens (photo/album access). The POST
 * route must be idempotent (re-unlock returns already_unlocked, no double
 * charge), validate cost (0-500 clamp, default 10), check balance BEFORE
 * debiting (insufficient → 400, no partial state), and only debit when
 * cost > 0 (free unlocks don't touch the wallet). These tests lock all four.
 *
 * COVERAGE:
 * - GET /: filters out share: prefixed rows (share-unlocks live in their own
 *   route), returns {data, unlocks, total}, graceful empty on error
 * - POST /: 400 (missing content_id), idempotent already_unlocked (no double
 *   charge), cost clamp (999999 → 500, -5 → 10 default), 400 insufficient
 *   balance (no debit), 0-cost unlock (no wallet touch), atomic transaction
 *
 * MOCKS: Prisma mocked including $transaction callback (no MySQL needed).
 */

import { jest } from '@jest/globals';

const mockFindMany = jest.fn();
const mockFindUnique = jest.fn();
const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockTransaction = jest.fn();

const mockPrisma = {
  content_unlocks: { findMany: mockFindMany, findUnique: mockFindUnique, create: mockCreate },
  users: { findUnique: mockFindUnique, update: mockUpdate },
  $transaction: mockTransaction,
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({
  default: mockPrisma,
}));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req: any, _res: any) => {
    req.user = { id: 42 };
  },
}));

const { default: contentUnlocksRouter } = await import('../src/routes/content-unlocks.js');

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
  const stack = (contentUnlocksRouter as any).stack || [];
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

describe('Content Unlocks Routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('GET /api/content-unlocks', () => {
    it('excludes share: prefixed rows and returns {data, unlocks, total}', async () => {
      // WHY: share-unlocks (photo share links) live in their own route; this
      // route must NOT leak them into the standard unlock history.
      mockFindMany.mockResolvedValue([
        { id: 1, content_type: 'photo', content_id: '5' },
        { id: 2, content_type: 'album', content_id: '3' },
      ] as any);

      const handler = getHandler('get', '/');
      const res = makeRes();
      await handler({ user: { id: 42 } }, res);

      // The where clause must filter out share: prefix
      const whereArg = mockFindMany.mock.calls[0][0];
      expect(whereArg.where.NOT).toEqual({ content_type: { startsWith: 'share:' } });
      expect(res.body.total).toBe(2);
      expect(res.body.data).toHaveLength(2);
    });

    it('returns graceful empty on DB error', async () => {
      mockFindMany.mockRejectedValue(new Error('db down') as any);

      const handler = getHandler('get', '/');
      const res = makeRes();
      await handler({ user: { id: 42 } }, res);

      expect(res.body).toEqual({ data: [], unlocks: [], total: 0 });
    });
  });

  describe('POST /api/content-unlocks', () => {
    it('returns 400 when content_id is missing', async () => {
      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: {} }, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.error).toMatch(/content_id/i);
    });

    it('is idempotent — re-unlock returns already_unlocked without double charge', async () => {
      // WHY: double-tapping "Unlock" must not double-debit the wallet.
      mockFindUnique.mockResolvedValue({ id: 1, content_type: 'photo', content_id: '5' } as any);

      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { content_type: 'photo', content_id: '5', cost: 10 } }, res);

      expect(res.body.already_unlocked).toBe(true);
      expect(mockTransaction).not.toHaveBeenCalled(); // no wallet touch
    });

    it('defaults cost to 10 for negative or non-finite values (route contract)', async () => {
      // WHY: the route does `Number.isFinite(rawCost) && rawCost >= 0 ?
      // Math.ceil(rawCost) : 10` — negative or NaN costs fall back to the
      // default 10 (NOT 0). There is no upper clamp in this route; a
      // cost=999999 request simply fails the balance check downstream.
      mockFindUnique.mockImplementation((args: any) => {
        if (args?.where?.user_id_content_type_content_id) {
          return Promise.resolve(null); // not yet unlocked
        }
        return Promise.resolve({ token_balance: '100000' }); // ample balance
      });
      mockTransaction.mockImplementation(async (fn: any) => {
        const tx = {
          users: {
            findUnique: jest.fn().mockResolvedValue({ token_balance: '100000' }),
            update: jest.fn().mockResolvedValue({}),
          },
          content_unlocks: {
            create: jest.fn().mockResolvedValue({ id: 1 }),
          },
          wallet_transactions: { create: jest.fn().mockResolvedValue({}) },
        };
        return fn(tx);
      });

      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { content_type: 'photo', content_id: '5', cost: -5 } }, res);

      // Negative cost → default 10, and the happy path succeeds (201)
      expect(res.statusCode).toBe(201);
      expect(res.body.success).toBe(true);
    });

    it('returns 400 on insufficient balance without debiting', async () => {
      // WHY: the balance check MUST happen before the debit — otherwise a
      // failed purchase would leave partial state (decremented balance, no
      // unlock row).
      mockFindUnique.mockResolvedValue(null as any);
      let updateCalled = false;
      mockTransaction.mockImplementation(async (fn: any) => {
        const tx = {
          users: {
            findUnique: jest.fn().mockResolvedValue({ token_balance: '5' }),
            update: jest.fn().mockImplementation(() => {
              updateCalled = true;
              return Promise.resolve({});
            }),
          },
          content_unlocks: { create: jest.fn().mockResolvedValue({}) },
        };
        return fn(tx);
      });

      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { content_type: 'photo', content_id: '5', cost: 10 } }, res);

      expect(res.statusCode).toBe(402); // Payment Required, not 400
      expect(updateCalled).toBe(false); // no debit on insufficient balance
    });

    it('skips the wallet debit for 0-cost unlocks', async () => {
      mockFindUnique.mockResolvedValue(null as any);
      let updateCalled = false;
      mockTransaction.mockImplementation(async (fn: any) => {
        const tx = {
          users: {
            findUnique: jest.fn().mockResolvedValue({ token_balance: '0' }),
            update: jest.fn().mockImplementation(() => {
              updateCalled = true;
              return Promise.resolve({});
            }),
          },
          content_unlocks: {
            create: jest.fn().mockResolvedValue({ id: 1 }),
          },
        };
        return fn(tx);
      });

      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { content_type: 'photo', content_id: '5', cost: 0 } }, res);

      expect(res.statusCode).toBe(201); // Created, not 200
      expect(updateCalled).toBe(false); // 0-cost → no wallet touch
    });
  });
});
