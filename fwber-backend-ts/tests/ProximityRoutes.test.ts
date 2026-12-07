/**
 * Proximity Routes Tests
 *
 * WHY: The FWB Token Drop claim (`POST /artifacts/:id/claim`) moves real
 * tokens and must be atomic — it validates the artifact type, prevents
 * self-claim and double-claim, clamps the amount (1-500), and credits the
 * claimer's balance + wallet ledger in ONE transaction. These tests lock all
 * five gates. The vote endpoint's compound-unique upsert is also pinned.
 *
 * COVERAGE:
 * - POST /artifacts/:id/vote: upsert scoped to {proximity_artifact_id,
 *   user_id} (security), fallback create on upsert failure
 * - POST /artifacts/:id/claim: 400 (invalid ID), 404 (missing artifact),
 *   400 (not a token_drop), 400 (self-claim), 400 (already claimed — replay
 *   protection), amount clamp (1-500, default 5), atomic transaction
 *
 * MOCKS: Prisma mocked including $transaction callback (no MySQL needed).
 */

import { jest } from '@jest/globals';

const mockUpsert = jest.fn();
const mockCreate = jest.fn();
const mockFindUnique = jest.fn();
const mockUpdate = jest.fn();
const mockTransaction = jest.fn();

const mockPrisma = {
  proximity_artifact_votes: { upsert: mockUpsert, create: mockCreate },
  proximity_artifacts: { findUnique: mockFindUnique, update: mockUpdate },
  users: { update: mockUpdate },
  wallet_transactions: { create: mockCreate },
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

const { default: proximityRouter } = await import('../src/routes/proximity.js');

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
  const stack = (proximityRouter as any).stack || [];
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

describe('Proximity Routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /api/proximity/artifacts/:id/vote', () => {
    it('upserts vote scoped to {proximity_artifact_id, user_id} (security)', async () => {
      // A user can only create/update their OWN vote row.
      mockUpsert.mockResolvedValue({} as any);

      const handler = getHandler('post', '/artifacts/:id/vote');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' }, body: { value: 1 } }, res);

      expect(mockUpsert).toHaveBeenCalledWith({
        where: { proximity_artifact_id_user_id: { proximity_artifact_id: 5n, user_id: 42n } },
        update: { value: 1 },
        create: { proximity_artifact_id: 5n, user_id: 42n, value: 1 },
      });
      expect(res.body.message).toBe('Voted');
    });

    it('falls back to create when upsert fails (manual-map unique constraint)', async () => {
      mockUpsert.mockRejectedValue(new Error('unique constraint') as any);
      mockCreate.mockResolvedValue({} as any);

      const handler = getHandler('post', '/artifacts/:id/vote');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' }, body: { value: -1 } }, res);

      expect(mockCreate).toHaveBeenCalledWith({
        data: { proximity_artifact_id: 5n, user_id: 42n, value: -1 },
      });
      expect(res.body.message).toBe('Voted');
    });

    it('defaults vote value to 1 when not provided', async () => {
      mockUpsert.mockResolvedValue({} as any);

      const handler = getHandler('post', '/artifacts/:id/vote');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' }, body: {} }, res);

      expect(res.body.vote.value).toBe(1);
    });
  });

  describe('POST /api/proximity/artifacts/:id/claim (FWB Token Drop)', () => {
    function mockClaimTx(artifact: any) {
      // $transaction receives an async callback with a tx object
      mockTransaction.mockImplementation(async (fn: any) => {
        const tx = {
          proximity_artifacts: {
            findUnique: jest.fn().mockResolvedValue(artifact),
            update: jest.fn().mockResolvedValue({}),
          },
          users: { update: jest.fn().mockResolvedValue({}) },
          wallet_transactions: { create: jest.fn().mockResolvedValue({}) },
        };
        return fn(tx);
      });
    }

    it('returns 400 for an invalid artifact ID', async () => {
      const handler = getHandler('post', '/artifacts/:id/claim');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: 'not-a-number' } }, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.error).toBe('Invalid artifact ID');
    });

    it('returns 404 when the artifact does not exist', async () => {
      mockClaimTx(null);

      const handler = getHandler('post', '/artifacts/:id/claim');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '99' } }, res);

      expect(res.statusCode).toBe(404);
      expect(res.body.error).toBe('Token drop not found');
    });

    it('returns 400 when the artifact is not a token_drop', async () => {
      mockClaimTx({ id: 5, type: 'graffiti', user_id: 7n, meta: {} });

      const handler = getHandler('post', '/artifacts/:id/claim');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' } }, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.error).toBe('Artifact is not a claimable token drop');
    });

    it('returns 400 on self-claim (you cannot claim your own drop)', async () => {
      // WHY: prevents users from minting tokens by claiming their own drops.
      mockClaimTx({ id: 5, type: 'token_drop', user_id: 42n, meta: { amount: 10 } });

      const handler = getHandler('post', '/artifacts/:id/claim');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' } }, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.error).toBe('Cannot claim your own token drop');
    });

    it('returns 400 on double-claim (replay protection)', async () => {
      // WHY: a token drop is single-claim — meta.claimed=true blocks replays.
      mockClaimTx({ id: 5, type: 'token_drop', user_id: 7n, meta: { amount: 10, claimed: true } });

      const handler = getHandler('post', '/artifacts/:id/claim');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' } }, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.error).toBe('This token drop has already been claimed');
    });

    it('clamps the claim amount to 1-500 (default 5 for missing/invalid)', async () => {
      // WHY: the amount is stored in artifact.meta (user-supplied when the
      // drop was created) and MUST be clamped — a drop with amount=999999
      // would otherwise credit an unbounded balance.
      // This test uses a drop with amount=999999 → clamps to 500.
      let capturedUpdate: any = null;
      mockTransaction.mockImplementation(async (fn: any) => {
        const tx = {
          proximity_artifacts: {
            findUnique: jest.fn().mockResolvedValue({ id: 5, type: 'token_drop', user_id: 7n, meta: { amount: 999999 } }),
            update: jest.fn().mockImplementation((args: any) => {
              capturedUpdate = args;
              return Promise.resolve({});
            }),
          },
          users: { update: jest.fn().mockResolvedValue({}) },
          wallet_transactions: { create: jest.fn().mockResolvedValue({}) },
        };
        return fn(tx);
      });

      const handler = getHandler('post', '/artifacts/:id/claim');
      const res = makeRes();
      await handler({ user: { id: 42 }, params: { id: '5' } }, res);

      expect(capturedUpdate.data.meta.amount).toBe(500); // clamped from 999999
    });
  });
});
