/**
 * Share Unlocks Routes Tests
 *
 * WHY: Share unlocks track photo-share link grants (`share:{platform}`
 * prefixed content_unlocks rows). The POST route must be free (cost:0),
 * idempotent (upsert on compound-unique), and normalize the platform name.
 * These tests lock the upsert contract and the free-cost invariant.
 *
 * COVERAGE:
 * - POST /: upsert scoped to compound-unique {user_id, content_type,
 *   content_id} with content_type = `share:{platform}` prefix, cost:0 on
 *   create (shares are free), platform normalization, numeric content_id
 *   → target_profile_id number, 500 on error
 *
 * MOCKS: Prisma mocked (no MySQL needed).
 */

import { jest } from '@jest/globals';

const mockUpsert = jest.fn();

const mockPrisma = {
  content_unlocks: { upsert: mockUpsert },
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({
  default: mockPrisma,
}));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req: any, _res: any) => {
    req.user = { id: 42 };
  },
}));

const { default: shareUnlocksRouter } = await import('../src/routes/share-unlocks.js');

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
  const stack = (shareUnlocksRouter as any).stack || [];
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

describe('Share Unlocks Routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /api/share-unlocks', () => {
    it('upserts a free (cost:0) share unlock scoped to compound-unique keys', async () => {
      // WHY: shares are FREE — the create path must set cost:0 so the wallet
      // is never touched. The upsert is idempotent: re-sharing the same
      // target to the same platform updates updated_at, never duplicates.
      mockUpsert.mockResolvedValue({ id: 1, user_id: 42n } as any);

      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { platform: 'whatsapp', target_profile_id: '7' } }, res);

      expect(mockUpsert).toHaveBeenCalledWith({
        where: {
          user_id_content_type_content_id: {
            user_id: 42n,
            content_type: 'share:whatsapp',
            content_id: '7',
          },
        },
        update: expect.objectContaining({ updated_at: expect.any(Date) }),
        create: expect.objectContaining({
          user_id: 42n,
          content_type: 'share:whatsapp',
          content_id: '7',
          cost: 0, // shares are free — wallet never touched
        }),
      });
      expect(res.body.success).toBe(true);
    });

    it('converts numeric content_id to target_profile_id number', async () => {
      // The frontend needs a numeric target_profile_id for the share card;
      // non-numeric IDs (e.g. 'invite-123') map to 0.
      mockUpsert.mockResolvedValue({ id: 1, user_id: 42n } as any);

      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { platform: 'copy', target_profile_id: '7' } }, res);

      expect(res.body.unlock.target_profile_id).toBe(7); // numeric string → number
      expect(res.body.unlock.platform).toBe('copy');
    });

    it('maps non-numeric content_id to target_profile_id 0', async () => {
      mockUpsert.mockResolvedValue({ id: 1, user_id: 42n } as any);

      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { platform: 'sms', content_id: 'invite-abc' } }, res);

      expect(res.body.unlock.target_profile_id).toBe(0); // non-numeric → 0
    });

    it('defaults to platform "copy" when none provided', async () => {
      mockUpsert.mockResolvedValue({ id: 1, user_id: 42n } as any);

      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: {} }, res);

      expect(res.body.unlock.platform).toBe('copy');
    });

    it('returns 500 on DB error', async () => {
      mockUpsert.mockRejectedValue(new Error('db down') as any);

      const handler = getHandler('post', '/');
      const res = makeRes();
      await handler({ user: { id: 42 }, body: { platform: 'whatsapp' } }, res);

      expect(res.statusCode).toBe(500);
      expect(res.body.error).toBe('Failed to record share unlock');
    });
  });
});
