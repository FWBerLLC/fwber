/**
 * Merchant Portal Routes Tests
 *
 * WHY: The redemption flow (`POST /inventory/redeem`) is the Merchant QR
 * scanner's critical path — it must be single-use (409 on replay), scoped to
 * the merchant's own inventory (404 for other merchants' codes), and must
 * never accept an empty code. These tests lock all three, plus the
 * merchant-gate (403 for non-merchants).
 *
 * COVERAGE:
 * - POST /inventory/redeem: 403 (not a merchant), 400 (empty code), 404
 *   (invalid code OR other merchant's code — ownership boundary), 409
 *   (already redeemed — single-use enforcement), 200 happy path (marks
 *   redeemed_at, returns item + buyer name), numeric-code OR lookup, 500 on
 *   error
 *
 * MOCKS: Prisma + getMerchantProfile mocked (no MySQL needed).
 */

import { jest } from '@jest/globals';

const mockFindFirst = jest.fn();
const mockUpdate = jest.fn();
const mockMerchantFindUnique = jest.fn();

const mockPrisma = {
  inventory_redemptions: { findFirst: mockFindFirst, update: mockUpdate },
  merchant_profiles: { findUnique: mockMerchantFindUnique },
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({
  default: mockPrisma,
}));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req: any, _res: any) => {
    req.user = { id: 42 };
  },
}));
// NOTE: getMerchantProfile is a LOCAL function in merchant-portal.ts that
// queries prisma.merchant_profiles.findUnique — mock at the Prisma level,
// not via module mock (there is no lib/merchant.js to mock).

const { default: merchantRouter } = await import('../src/routes/merchant-portal.js');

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
  const stack = (merchantRouter as any).stack || [];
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

describe('Merchant Portal — Inventory Redemption', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const redemption = {
    id: 10,
    redemption_code: 'FWB-ABC123-XY9Z',
    redeemed_at: null,
    merchant_inventories: { name: 'Coffee', merchant_profile_id: 1 },
    users: { id: 42, name: 'Bob', user_profiles: [{ display_name: 'Bob B' }] },
  };

  it('returns 403 when the caller is not a merchant', async () => {
    mockMerchantFindUnique.mockResolvedValue(null as any);

    const handler = getHandler('post', '/inventory/redeem');
    const res = makeRes();
    await handler({ user: { id: 42 }, body: { code: 'FWB-ABC123-XY9Z' } }, res);

    expect(res.statusCode).toBe(403);
    expect(res.body.message).toBe('Not a merchant');
  });

  it('returns 400 when the code is empty', async () => {
    mockMerchantFindUnique.mockResolvedValue({ id: 1 } as any);

    const handler = getHandler('post', '/inventory/redeem');
    const res = makeRes();
    await handler({ user: { id: 42 }, body: {} }, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.message).toBe('Redemption code required');
  });

  it('returns 404 for an invalid code or another merchant\'s item (ownership boundary)', async () => {
    // WHY: the merchant_profile_id check is the security boundary — a merchant
    // cannot redeem codes belonging to a different merchant's inventory.
    mockMerchantFindUnique.mockResolvedValue({ id: 1 } as any);
    mockFindFirst.mockResolvedValue({
      ...redemption,
      merchant_inventories: { name: 'Coffee', merchant_profile_id: 999 }, // different merchant
    } as any);

    const handler = getHandler('post', '/inventory/redeem');
    const res = makeRes();
    await handler({ user: { id: 42 }, body: { code: 'FWB-ABC123-XY9Z' } }, res);

    expect(res.statusCode).toBe(404);
    expect(res.body.message).toBe('Invalid redemption code');
  });

  it('returns 409 when the code was already redeemed (single-use enforcement)', async () => {
    // WHY: replay protection — a QR code scanned twice must fail the second
    // time. This is the POS terminal's most important guard against
    // double-spend.
    mockMerchantFindUnique.mockResolvedValue({ id: 1 } as any);
    mockFindFirst.mockResolvedValue({
      ...redemption,
      redeemed_at: new Date(), // already used
    } as any);

    const handler = getHandler('post', '/inventory/redeem');
    const res = makeRes();
    await handler({ user: { id: 42 }, body: { code: 'FWB-ABC123-XY9Z' } }, res);

    expect(res.statusCode).toBe(409);
    expect(res.body.message).toBe('Redemption code has already been used');
  });

  it('marks the redemption used and returns item + buyer name on happy path', async () => {
    mockMerchantFindUnique.mockResolvedValue({ id: 1 } as any);
    mockFindFirst.mockResolvedValue(redemption as any);
    mockUpdate.mockResolvedValue({ ...redemption, redeemed_at: new Date() } as any);

    const handler = getHandler('post', '/inventory/redeem');
    const res = makeRes();
    await handler({ user: { id: 42 }, body: { code: 'FWB-ABC123-XY9Z' } }, res);

    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: 10 },
      data: expect.objectContaining({ redeemed_at: expect.any(Date) }),
    });
    expect(res.body.success).toBe(true);
    expect(res.body.item_name).toBe('Coffee');
    expect(res.body.user_name).toBe('Bob B'); // prefers display_name over name
  });

  it('supports numeric codes via OR lookup (id or redemption_code)', async () => {
    mockMerchantFindUnique.mockResolvedValue({ id: 1 } as any);
    mockFindFirst.mockResolvedValue(redemption as any);
    mockUpdate.mockResolvedValue({} as any);

    const handler = getHandler('post', '/inventory/redeem');
    const res = makeRes();
    await handler({ user: { id: 42 }, body: { code: '12345' } }, res);

    // Numeric codes use an OR: [{redemption_code}, {id}] lookup
    const whereArg = mockFindFirst.mock.calls[0][0];
    expect(whereArg.where.OR).toBeDefined();
    expect(res.body.success).toBe(true);
  });

  it('returns 500 on DB error', async () => {
    mockMerchantFindUnique.mockResolvedValue({ id: 1 } as any);
    mockFindFirst.mockRejectedValue(new Error('db down') as any);

    const handler = getHandler('post', '/inventory/redeem');
    const res = makeRes();
    await handler({ user: { id: 42 }, body: { code: 'FWB-ABC123-XY9Z' } }, res);

    expect(res.statusCode).toBe(500);
    expect(res.body.success).toBe(false);
  });
});
