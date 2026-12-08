/**
 * MerchantPortalRoutes.test.ts — contract tests for `src/routes/merchant-portal.ts`
 *
 * WHY: 18 endpoints behind the merchant dashboard (`/merchant/*`), zero prior
 * coverage. This router handles money-adjacent flows (inventory redemption,
 * paid promotions, loyalty settings), so silent defects here cost real value.
 *
 * The highest-value surface is `POST /inventory/redeem`: it is the merchant-side
 * half of a purchase. The important property there is CROSS-MERCHANT ISOLATION —
 * a merchant must never redeem another merchant's voucher. That guard
 * (`redemption.merchant_inventories?.merchant_profile_id !== profile.id`) is
 * exercised explicitly, as is the single-use `409`.
 *
 * Also pinned:
 *   - `POST /register` validation and the "already registered" rejection
 *   - `PUT /profile` partial-update semantics (undefined fields must not clobber)
 *   - `POST /promotions` auto-provisioning a merchant profile for a caller that
 *     has none — worth knowing because it means an ordinary user hitting this
 *     endpoint silently becomes a merchant
 *   - the custom `serialize()` BigInt/Decimal conversion
 *
 * MOCKING: repo ESM pattern — `jest.unstable_mockModule` then `await import(...)`
 * of the router. `jest.mock` does not work under this setup.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import request from 'supertest';
import express from 'express';

type MockFn = jest.Mock<(...args: any[]) => Promise<any>>;

const m: Record<string, MockFn> = {
  merchantProfilesFindUnique: jest.fn(),
  merchantProfilesCreate: jest.fn(),
  merchantProfilesUpdate: jest.fn(),
  paymentsCount: jest.fn(),
  paymentsAggregate: jest.fn(),
  settingsFindUnique: jest.fn(),
  settingsUpsert: jest.fn(),
  redemptionsFindFirst: jest.fn(),
  redemptionsUpdate: jest.fn(),
  inventoriesFindMany: jest.fn(),
  inventoriesCreate: jest.fn(),
  inventoriesDelete: jest.fn(),
  redemptionsCreate: jest.fn(),
};

const mockPrisma = {
  merchant_profiles: {
    findUnique: m.merchantProfilesFindUnique,
    create: m.merchantProfilesCreate,
    update: m.merchantProfilesUpdate,
  },
  merchant_payments: { count: m.paymentsCount, aggregate: m.paymentsAggregate },
  autonomous_settings: { findUnique: m.settingsFindUnique, upsert: m.settingsUpsert },
  inventory_redemptions: {
    findFirst: m.redemptionsFindFirst,
    update: m.redemptionsUpdate,
    create: m.redemptionsCreate,
  },
  merchant_inventories: {
    findMany: m.inventoriesFindMany,
    create: m.inventoriesCreate,
    delete: m.inventoriesDelete,
  },
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req: any, _res: any, next: any) => { req.user = { id: '42', role: 'user' }; next(); },
}));

const { default: router } = await import('../src/routes/merchant-portal.js');

const app = express();
app.use(express.json());
app.use('/api/merchant-portal', router);

const call = (verb: 'get' | 'post' | 'put' | 'delete', p: string, body?: any) => {
  const r = (request(app) as any)[verb](`/api/merchant-portal${p}`);
  return body === undefined ? r : r.send(body);
};

const MERCHANT = { id: 7n, user_id: 42n, business_name: 'Anchor Bar', category: 'bar', verification_status: 'verified' };

beforeEach(() => {
  jest.clearAllMocks();
  m.merchantProfilesFindUnique.mockResolvedValue(null);
  m.merchantProfilesCreate.mockResolvedValue(MERCHANT);
  m.merchantProfilesUpdate.mockResolvedValue(MERCHANT);
  m.paymentsCount.mockResolvedValue(0);
  m.paymentsAggregate.mockResolvedValue({ _sum: { amount: 0 } });
  m.settingsFindUnique.mockResolvedValue(null);
  m.settingsUpsert.mockResolvedValue({});
  m.redemptionsFindFirst.mockResolvedValue(null);
  m.redemptionsUpdate.mockResolvedValue({ id: 1n, redeemed_at: new Date() });
  m.inventoriesFindMany.mockResolvedValue([]);
  m.inventoriesCreate.mockResolvedValue({ id: 1n });
  m.inventoriesDelete.mockResolvedValue({ id: 1n });
  m.redemptionsCreate.mockResolvedValue({ id: 1n });
});

describe('POST /api/merchant-portal/register', () => {
  it('rejects a missing business_name or category with 400', async () => {
    expect((await call('post', '/register', { category: 'bar' })).status).toBe(400);
    expect((await call('post', '/register', { business_name: 'X' })).status).toBe(400);
    expect(m.merchantProfilesCreate).not.toHaveBeenCalled();
  });

  it('rejects an already-registered merchant with 400 and echoes the profile', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);

    const res = await call('post', '/register', { business_name: 'Anchor Bar', category: 'bar' });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Already registered as merchant');
    expect(res.body.merchant).toBeDefined();
    expect(m.merchantProfilesCreate).not.toHaveBeenCalled();
  });

  it('creates a merchant in `pending` verification state', async () => {
    const res = await call('post', '/register', { business_name: 'Anchor Bar', category: 'bar', description: 'd', address: 'a' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(m.merchantProfilesCreate.mock.calls[0][0].data).toMatchObject({
      user_id: 42n,
      business_name: 'Anchor Bar',
      category: 'bar',
      description: 'd',
      address: 'a',
      verification_status: 'pending',
    });
  });

  it('returns 500 (not 200) when the create fails', async () => {
    m.merchantProfilesCreate.mockRejectedValue(new Error('db down'));

    const res = await call('post', '/register', { business_name: 'A', category: 'b' });

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
  });
});

describe('GET/PUT /api/merchant-portal/profile', () => {
  it('reports is_merchant:false for a non-merchant', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(null);
    expect((await call('get', '/profile')).body).toEqual({ is_merchant: false });
  });

  it('reports is_merchant:true and serializes the profile', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);

    const res = await call('get', '/profile');

    expect(res.body.is_merchant).toBe(true);
    expect(res.body.business_name).toBe('Anchor Bar');
  });

  it('DOCUMENTED PATTERN: degrades to {is_merchant:false} on a query error', async () => {
    m.merchantProfilesFindUnique.mockRejectedValue(new Error('db down'));
    expect((await call('get', '/profile')).body).toEqual({ is_merchant: false });
  });

  it('404s a profile update for a non-merchant', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(null);

    const res = await call('put', '/profile', { business_name: 'X' });

    expect(res.status).toBe(404);
    expect(m.merchantProfilesUpdate).not.toHaveBeenCalled();
  });

  it('PARTIAL UPDATE: does not clobber fields that were not supplied', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);

    await call('put', '/profile', { description: 'new desc' });

    const data = m.merchantProfilesUpdate.mock.calls[0][0].data;
    expect(data).toEqual({ description: 'new desc' });
    // A falsy-but-valid value must survive, so `description: ''` is honoured.
    expect(data).not.toHaveProperty('business_name');
    expect(data).not.toHaveProperty('category');
    expect(data).not.toHaveProperty('address');
  });

  it('honours explicitly-empty strings for optional fields', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);

    await call('put', '/profile', { description: '', address: '' });

    const data = m.merchantProfilesUpdate.mock.calls[0][0].data;
    expect(data).toEqual({ description: '', address: '' });
  });

  it('returns 500 when the update fails', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);
    m.merchantProfilesUpdate.mockRejectedValue(new Error('db down'));

    const res = await call('put', '/profile', { business_name: 'X' });

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
  });
});

describe('POST /api/merchant-portal/promotions', () => {
  it('NOTABLE: auto-provisions a merchant profile for a caller without one', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(null);

    const res = await call('post', '/promotions', { title: 'Happy Hour' });

    // An ordinary user hitting this endpoint silently becomes a merchant.
    expect(m.merchantProfilesCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          user_id: 42n,
          business_name: 'FWBer Merchant',
          category: 'general',
          verification_status: 'pending',
        }),
      }),
    );
    expect(res.status).toBe(201); // created
  });

  it('does NOT create a second profile when one already exists', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);

    await call('post', '/promotions', { title: 'Happy Hour' });

    expect(m.merchantProfilesCreate).not.toHaveBeenCalled();
  });

  it('normalises a missing discount_value to "10% OFF"', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);

    await call('post', '/promotions', { title: 'Happy Hour' });

    const row = JSON.parse(m.settingsUpsert.mock.calls[0][0].create.value);
    expect(row[row.length - 1].discount_value).toBe('10% OFF');
  });

  it('trims the title and stores a blank promo_code as null', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);

    await call('post', '/promotions', { title: '  Happy Hour  ', promo_code: '' });

    const row = JSON.parse(m.settingsUpsert.mock.calls[0][0].create.value);
    expect(row[row.length - 1].title).toBe('Happy Hour');
    expect(row[row.length - 1].promo_code).toBeNull();
  });
});

describe('POST /api/merchant-portal/inventory/redeem (money-adjacent)', () => {
  const redemptionRow = (over: any = {}) => ({
    id: 5n,
    redemption_code: 'FWB-ABC123',
    redeemed_at: null,
    merchant_inventories: { id: 9n, merchant_profile_id: 7n, name: 'Free Drink' },
    users: { id: 99n, name: 'Buyer', user_profiles: [{ display_name: 'Bee' }] },
    ...over,
  });

  it('403s a non-merchant caller', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(null);

    const res = await call('post', '/inventory/redeem', { code: 'X' });

    expect(res.status).toBe(403);
    expect(m.redemptionsFindFirst).not.toHaveBeenCalled();
    expect(m.redemptionsUpdate).not.toHaveBeenCalled();
  });

  it('400s on a missing redemption code', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);

    const res = await call('post', '/inventory/redeem', { code: '   ' });

    expect(res.status).toBe(400);
    expect(m.redemptionsFindFirst).not.toHaveBeenCalled();
  });

  it('looks up a numeric code by EITHER redemption_code or id', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);

    await call('post', '/inventory/redeem', { code: '12345' });

    const where = m.redemptionsFindFirst.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ redemption_code: '12345' }, { id: 12345n }]);
  });

  it('uppercases a non-numeric code for lookup', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);

    await call('post', '/inventory/redeem', { code: 'fwb-abc' });

    expect(m.redemptionsFindFirst.mock.calls[0][0].where).toEqual({ redemption_code: 'FWB-ABC' });
  });

  it('CROSS-MERCHANT GUARD: refuses to redeem another merchant\'s voucher', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);
    // Owned by merchant profile 777, not this merchant's 7.
    m.redemptionsFindFirst.mockResolvedValue(
      redemptionRow({ merchant_inventories: { id: 9n, merchant_profile_id: 777n, name: 'Free Drink' } }),
    );

    const res = await call('post', '/inventory/redeem', { code: 'FWB-ABC123' });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Invalid redemption code');
    // The voucher must NOT be consumed by the wrong merchant.
    expect(m.redemptionsUpdate).not.toHaveBeenCalled();
  });

  it('404s an unknown code', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);
    m.redemptionsFindFirst.mockResolvedValue(null);

    const res = await call('post', '/inventory/redeem', { code: 'NOPE' });

    expect(res.status).toBe(404);
    expect(m.redemptionsUpdate).not.toHaveBeenCalled();
  });

  it('SINGLE USE: 409s a voucher that was already redeemed', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);
    m.redemptionsFindFirst.mockResolvedValue(redemptionRow({ redeemed_at: new Date('2026-01-01') }));

    const res = await call('post', '/inventory/redeem', { code: 'FWB-ABC123' });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe('Redemption code has already been used');
    expect(m.redemptionsUpdate).not.toHaveBeenCalled();
  });

  it('marks the voucher redeemed and reports item + buyer names', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);
    m.redemptionsFindFirst.mockResolvedValue(redemptionRow());

    const res = await call('post', '/inventory/redeem', { code: 'FWB-ABC123' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.item_name).toBe('Free Drink');
    expect(res.body.user_name).toBe('Bee'); // display_name wins over name
    expect(m.redemptionsUpdate.mock.calls[0][0]).toMatchObject({
      where: { id: 5n },
      data: expect.objectContaining({ redeemed_at: expect.any(Date) }),
    });
    // Both timestamps are stamped together.
    expect(m.redemptionsUpdate.mock.calls[0][0].data.updated_at).toBeInstanceOf(Date);
  });

  it('falls back to placeholder names when the joined rows are thin', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);
    // The inventory row EXISTS (so the cross-merchant guard passes) but has no
    // `name`, and the buyer has no profile display_name.
    m.redemptionsFindFirst.mockResolvedValue(redemptionRow({
      merchant_inventories: { id: 9n, merchant_profile_id: 7n },
      users: { id: 99n },
    }));

    const res = await call('post', '/inventory/redeem', { code: 'FWB-ABC123' });

    expect(res.body.item_name).toBe('Marketplace Item');
    expect(res.body.user_name).toBe('Customer');
  });

  it('ORPHAN GUARD: 404s when the redemption has no inventory row at all', async () => {
    // Worth pinning: the `merchant_inventories?.merchant_profile_id !== profile.id`
    // check runs BEFORE the placeholder fallbacks, so an orphaned redemption (its
    // inventory row deleted) can never be redeemed and never reaches the
    // "Marketplace Item" fallback. It surfaces as an invalid code.
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);
    m.redemptionsFindFirst.mockResolvedValue(redemptionRow({ merchant_inventories: null }));

    const res = await call('post', '/inventory/redeem', { code: 'FWB-ABC123' });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Invalid redemption code');
    expect(m.redemptionsUpdate).not.toHaveBeenCalled();
  });

  it('returns 500 when the redeem write fails', async () => {
    m.merchantProfilesFindUnique.mockResolvedValue(MERCHANT);
    m.redemptionsFindFirst.mockResolvedValue(redemptionRow());
    m.redemptionsUpdate.mockRejectedValue(new Error('db down'));

    const res = await call('post', '/inventory/redeem', { code: 'FWB-ABC123' });

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
  });
});

describe('router-level auth', () => {
  it('mounts `authenticate` as a router-level guard', () => {
    const layers = (router as any).stack;
    expect(layers.length).toBeGreaterThan(0);
    expect(layers[0].name).toBe('authenticate');
    expect(layers[0].route).toBeUndefined();
  });
});
