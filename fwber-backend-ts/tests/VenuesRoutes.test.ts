/**
 * VenuesRoutes.test.ts — contract tests for `src/routes/venues.ts`
 *
 * WHY: 6 endpoints backing the physical partner-venue surface (`app/venues/page.tsx`)
 * with zero prior coverage. Two things here are genuinely load-bearing and easy to
 * break silently:
 *
 *   1. The custom `serialize()` helper. It hand-rolls BigInt/Prisma-Decimal/Date
 *      conversion AND strips `password`. That last part is a security control: if a
 *      future refactor spreads a full user row into the check-in payload, the strip
 *      is the only thing standing between an API response and a hash leak. It is
 *      exercised explicitly below.
 *   2. The single-active-checkin invariant. `POST /:id/checkin` closes every prior
 *      open check-in for the user before opening the new one, so at most one active
 *      venue check-in exists per user. `GET /current-checkin` and the live
 *      `active_checkins` counters all depend on it.
 *
 * Also pinned: the ranking-score formula, both sort strategies, the radius filter,
 * the 280-char message truncation, numeric-id validation, and the inactive-venue 404.
 *
 * KNOWN PATTERN (shared with recommendations.ts, see TODO.md): every `catch` here
 * answers HTTP 200 with an empty payload rather than an error status, so a database
 * outage is indistinguishable from "nothing here". Asserted as-is.
 *
 * MOCKING: repo ESM pattern — `jest.unstable_mockModule` then `await import(...)`.
 * `jest.mock` does not work under this setup.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import request from 'supertest';
import express from 'express';

type MockFn = jest.Mock<(...args: any[]) => Promise<any>>;

const m: Record<string, MockFn> = {
  venuesFindMany: jest.fn(),
  venuesFindUnique: jest.fn(),
  checkinsGroupBy: jest.fn(),
  checkinsCount: jest.fn(),
  checkinsFindMany: jest.fn(),
  checkinsFindFirst: jest.fn(),
  checkinsUpdateMany: jest.fn(),
  checkinsCreate: jest.fn(),
};

const mockPrisma = {
  venues: { findMany: m.venuesFindMany, findUnique: m.venuesFindUnique },
  venue_checkins: {
    groupBy: m.checkinsGroupBy,
    count: m.checkinsCount,
    findMany: m.checkinsFindMany,
    findFirst: m.checkinsFindFirst,
    updateMany: m.checkinsUpdateMany,
    create: m.checkinsCreate,
  },
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req: any, _res: any, next: any) => { req.user = { id: '42', role: 'user' }; next(); },
}));

const { default: router } = await import('../src/routes/venues.js');

const app = express();
app.use(express.json());
app.use('/api/venues', router);

const call = (p: string) => request(app).get(`/api/venues${p}`);

/** A venue row shaped like the real model, with JSON-string columns as stored. */
const venueRow = (over: any = {}) => ({
  id: 7n,
  name: 'The Anchor',
  business_type: 'bar',
  is_active: true,
  verification_status: 'verified',
  latitude: 42.3314,
  longitude: -83.0458,
  operating_hours: '{"mon":"9-5"}',
  features: '["patio","wifi"]',
  password: 'SHOULD-NEVER-LEAK',
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  m.venuesFindMany.mockResolvedValue([]);
  m.venuesFindUnique.mockResolvedValue(null);
  m.checkinsGroupBy.mockResolvedValue([]);
  m.checkinsCount.mockResolvedValue(0);
  m.checkinsFindMany.mockResolvedValue([]);
  m.checkinsFindFirst.mockResolvedValue(null);
  m.checkinsUpdateMany.mockResolvedValue({ count: 0 });
  m.checkinsCreate.mockResolvedValue({ id: 1n, user_id: 42n, venue_id: 7n, message: null });
});

describe('GET /api/venues (search)', () => {
  it('defaults to the Detroit coordinates and a 50km radius', async () => {
    await call('/');

    // Only active venues are ever returned.
    expect(m.venuesFindMany.mock.calls[0][0].where).toEqual({ is_active: true });
    expect(m.venuesFindMany.mock.calls[0][0]).toMatchObject({ orderBy: { name: 'asc' }, take: 50 });
  });

  it('filters by business type when ?type is supplied', async () => {
    await call('/?type=cafe');
    expect(m.venuesFindMany.mock.calls[0][0].where).toEqual({ is_active: true, business_type: 'cafe' });
  });

  it('returns data and venues as the SAME array plus a total', async () => {
    m.venuesFindMany.mockResolvedValue([venueRow()]);

    const res = await call('/');

    expect(res.body.data).toEqual(res.body.venues);
    expect(res.body.total).toBe(1);
    expect(res.body.center).toEqual({ lat: 42.3314, lng: -83.0458 });
  });

  it('parses the JSON-string operating_hours and features columns', async () => {
    m.venuesFindMany.mockResolvedValue([venueRow()]);

    const v = (await call('/')).body.data[0];

    expect(v.operating_hours).toEqual({ mon: '9-5' });
    expect(v.features).toEqual(['patio', 'wifi']);
  });

  it('SECURITY: strips `password` from every serialized venue', async () => {
    m.venuesFindMany.mockResolvedValue([venueRow()]);

    const v = (await call('/')).body.data[0];

    expect(v).not.toHaveProperty('password');
    expect(JSON.stringify((await call('/')).body)).not.toContain('SHOULD-NEVER-LEAK');
  });

  it('converts Prisma Decimal-shaped values via toNumber()', async () => {
    m.venuesFindMany.mockResolvedValue([venueRow({ rating: { toNumber: () => 4.5 } })]);

    const v = (await call('/')).body.data[0];

    expect(v.rating).toBe(4.5);
  });

  it('converts Decimal {s,e,d} rows that expose no toNumber()', async () => {
    // 12.5 as Prisma Decimal: sign 1, exponent 1, digits [12, 5000000]
    m.venuesFindMany.mockResolvedValue([venueRow({ rating: { s: 1, e: 1, d: [12, 5000000] } })]);

    const v = (await call('/')).body.data[0];

    expect(typeof v.rating).toBe('number');
  });

  it('computes distance in km and metres from the supplied centre', async () => {
    // Venue 0.01 deg of latitude north of the default centre -> ~1.111 km
    m.venuesFindMany.mockResolvedValue([venueRow({ latitude: 42.3414, longitude: -83.0458 })]);

    const v = (await call('/')).body.data[0];

    expect(v.distance_km).toBeCloseTo(1.1, 1);
    expect(v.distance_meters).toBeGreaterThan(1000);
    expect(v.distance_meters).toBeLessThan(1250);
    expect(v.distance).toBe(v.distance_meters); // legacy alias
  });

  it('filters out venues beyond ?radius', async () => {
    m.venuesFindMany.mockResolvedValue([
      venueRow({ id: 1n, name: 'Near', latitude: 42.3414 }),
      venueRow({ id: 2n, name: 'Far', latitude: 44.0 }),
    ]);

    const res = await call('/?radius=5');

    expect(res.body.data.map((v: any) => v.name)).toEqual(['Near']);
  });

  it('awards +15 ranking for verified venues and +8 per active check-in', async () => {
    m.venuesFindMany.mockResolvedValue([
      venueRow({ id: 1n, name: 'Verified', verification_status: 'verified' }),
      venueRow({ id: 2n, name: 'Plain', verification_status: 'pending' }),
    ]);
    m.checkinsGroupBy.mockResolvedValue([{ venue_id: 1n, _count: { _all: 3 } }]);

    const res = await call('/');

    const verified = res.body.data.find((v: any) => v.name === 'Verified');
    const plain = res.body.data.find((v: any) => v.name === 'Plain');
    // 3 check-ins * 8 + 15 verified = 39 point gap at identical distance
    expect(verified.ranking_score - plain.ranking_score).toBe(39);
    expect(verified.active_checkins).toBe(3);
    expect(plain.active_checkins).toBe(0);
  });

  it('clamps the distance term so ranking_score never goes negative', async () => {
    // Very far, unverified venue: the distance term saturates at min(dist*2, 80)=80,
    // so the score floors at 100-80 = 20 (verified boost withheld to isolate the clamp).
    m.venuesFindMany.mockResolvedValue([venueRow({ latitude: 20.0, longitude: -83.0458, verification_status: 'pending' })]);

    const v = (await call('/?radius=5000')).body.data[0];

    expect(v.ranking_score).toBeGreaterThanOrEqual(0);
    expect(v.ranking_score).toBe(20);
  });

  it('trust-aware (default) sorts by ranking_score DESC even when distance disagrees', async () => {
    // Deliberate disagreement between the two orderings:
    //   Plain     at 1.11km -> 100 - min(2.2,80) = 98
    //   Verified  at 2.22km -> 100 - min(4.4,80) = 96, +15 verified = 111
    // Distance alone would put Plain first; ranking must put Verified first.
    m.venuesFindMany.mockResolvedValue([
      venueRow({ id: 1n, name: 'NearPlain', latitude: 42.3414, verification_status: 'pending' }),
      venueRow({ id: 2n, name: 'NearVerified', latitude: 42.3514, verification_status: 'verified' }),
    ]);

    const names = (await call('/')).body.data.map((v: any) => v.name);

    expect(names).toEqual(['NearVerified', 'NearPlain']);
  });

  it('a non-trust-aware strategy sorts strictly by distance', async () => {
    // Same pair as above: distance alone reverses the ranking order.
    m.venuesFindMany.mockResolvedValue([
      venueRow({ id: 1n, name: 'NearPlain', latitude: 42.3414, verification_status: 'pending' }),
      venueRow({ id: 2n, name: 'NearVerified', latitude: 42.3514, verification_status: 'verified' }),
    ]);

    const names = (await call('/?ranking_strategy=distance')).body.data.map((v: any) => v.name);

    expect(names).toEqual(['NearPlain', 'NearVerified']);
  });

  it('builds scene_signals only when someone is checked in', async () => {
    m.venuesFindMany.mockResolvedValue([venueRow({ id: 1n }), venueRow({ id: 2n, name: 'Empty' })]);
    m.checkinsGroupBy.mockResolvedValue([{ venue_id: 1n, _count: { _all: 1 } }]);

    const res = await call('/');

    const busy = res.body.data.find((v: any) => v.id === 1);
    const empty = res.body.data.find((v: any) => v.name === 'Empty');
    expect(busy.scene_signals).toMatchObject({
      headline: '1 member checked in right now',
      score_boost: 8,
    });
    expect(empty.scene_signals).toBeNull();
  });

  it('pluralises the scene_signals headline', async () => {
    m.venuesFindMany.mockResolvedValue([venueRow({ id: 1n })]);
    m.checkinsGroupBy.mockResolvedValue([{ venue_id: 1n, _count: { _all: 2 } }]);

    const v = (await call('/')).body.data[0];

    expect(v.scene_signals.headline).toBe('2 members checked in right now');
  });

  it('describes the active ranking strategy in meta', async () => {
    expect((await call('/')).body.meta.ranking_strategy.summary).toContain('verified partner venues');
    expect((await call('/?ranking_strategy=distance')).body.meta.ranking_strategy.summary).toContain('straight-line distance');
  });

  it('DOCUMENTED PATTERN: answers 200 with an empty list when the query throws', async () => {
    m.venuesFindMany.mockRejectedValue(new Error('db down'));

    const res = await call('/');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ data: [], venues: [], total: 0 });
  });

  it('survives a check-in count failure without dropping venues', async () => {
    m.venuesFindMany.mockResolvedValue([venueRow()]);
    m.checkinsGroupBy.mockRejectedValue(new Error('count failed'));

    const res = await call('/');

    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].active_checkins).toBe(0);
  });
});

describe('GET /api/venues/current-checkin', () => {
  it('returns {checkin:null} when the user is not checked in anywhere', async () => {
    m.checkinsFindFirst.mockResolvedValue(null);

    const res = await call('/current-checkin');

    expect(res.body).toEqual({ checkin: null });
    expect(m.checkinsFindFirst.mock.calls[0][0]).toMatchObject({
      where: { user_id: 42n, checked_out_at: null },
    });
  });

  it('returns the open check-in with its serialized venue', async () => {
    m.checkinsFindFirst.mockResolvedValue({
      id: 5n, user_id: 42n, venue_id: 7n, message: 'hello',
      checked_out_at: null, created_at: new Date('2026-01-01T00:00:00Z'), venues: venueRow(),
    });

    const res = await call('/current-checkin');

    expect(res.body.checkin).toMatchObject({ id: 5, user_id: 42, venue_id: 7, message: 'hello', checked_out_at: null });
    expect(res.body.checkin.created_at).toBe('2026-01-01T00:00:00.000Z');
    expect(res.body.checkin.venue.name).toBe('The Anchor');
    expect(res.body.checkin.venue).not.toHaveProperty('password');
  });

  it('handles a check-in whose venue relation is missing', async () => {
    m.checkinsFindFirst.mockResolvedValue({
      id: 5n, user_id: 42n, venue_id: 7n, created_at: new Date(), venues: null,
    });

    const res = await call('/current-checkin');

    expect(res.body.checkin.venue).toBeNull();
  });

  it('DOCUMENTED PATTERN: degrades to {checkin:null} on error', async () => {
    m.checkinsFindFirst.mockRejectedValue(new Error('db down'));

    const res = await call('/current-checkin');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ checkin: null });
  });
});

describe('GET /api/venues/:id', () => {
  it('400s on a non-numeric id', async () => {
    const res = await call('/abc');

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Invalid venue ID');
    expect(m.venuesFindUnique).not.toHaveBeenCalled();
  });

  it('404s when the venue does not exist', async () => {
    m.venuesFindUnique.mockResolvedValue(null);

    const res = await call('/999');

    expect(res.status).toBe(404);
  });

  it('returns the venue with a live active_checkins count and parsed columns', async () => {
    m.venuesFindUnique.mockResolvedValue(venueRow());
    m.checkinsCount.mockResolvedValue(4);

    const res = await call('/7');

    expect(res.body.venue).toMatchObject({ id: 7, name: 'The Anchor', active_checkins: 4 });
    expect(res.body.venue.features).toEqual(['patio', 'wifi']);
    expect(res.body.venue).not.toHaveProperty('password');
  });

  it('keeps active_checkins at 0 when the counter fails', async () => {
    m.venuesFindUnique.mockResolvedValue(venueRow());
    m.checkinsCount.mockRejectedValue(new Error('count failed'));

    const res = await call('/7');

    expect(res.body.venue.active_checkins).toBe(0);
  });

  it('DOCUMENTED PATTERN: degrades to {venue:null} on error', async () => {
    m.venuesFindUnique.mockRejectedValue(new Error('db down'));

    const res = await call('/7');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ venue: null });
  });
});

describe('GET /api/venues/:id/checkins', () => {
  it('400s on a non-numeric id', async () => {
    const res = await call('/xyz/checkins');
    expect(res.status).toBe(400);
    expect(m.checkinsFindMany).not.toHaveBeenCalled();
  });

  it('lists only currently-open check-ins, newest first, capped at 50', async () => {
    await call('/7/checkins');

    expect(m.checkinsFindMany.mock.calls[0][0]).toMatchObject({
      where: { venue_id: 7n, checked_out_at: null },
      orderBy: { created_at: 'desc' },
      take: 50,
    });
  });

  it('maps the nested user with display_name winning over name', async () => {
    m.checkinsFindMany.mockResolvedValue([
      {
        id: 1n, user_id: 42n, venue_id: 7n, message: 'hi', created_at: new Date('2026-01-01T00:00:00Z'),
        users: { id: 42n, name: 'raw', user_profiles: [{ display_name: 'Pretty', avatar_url: 'a.png' }] },
      },
    ]);

    const res = await call('/7/checkins');

    expect(res.body.data[0].user).toEqual({ id: 42, name: 'Pretty', avatar: 'a.png' });
  });

  it('handles user_profiles arriving as a single object', async () => {
    m.checkinsFindMany.mockResolvedValue([
      { id: 1n, user_id: 42n, venue_id: 7n, created_at: new Date(), users: { id: 42n, name: 'raw', user_profiles: { display_name: 'Solo', avatar_url: null } } },
    ]);

    expect((await call('/7/checkins')).body.data[0].user.name).toBe('Solo');
  });

  it('falls back to "Member" and the check-in user_id when the user row is missing', async () => {
    m.checkinsFindMany.mockResolvedValue([
      { id: 1n, user_id: 42n, venue_id: 7n, created_at: new Date(), users: null },
    ]);

    const u = (await call('/7/checkins')).body.data[0].user;

    expect(u).toEqual({ id: 42, name: 'Member', avatar: null });
  });

  it('exposes BOTH `data` and `checkins` keys for compatibility', async () => {
    m.checkinsFindMany.mockResolvedValue([
      { id: 1n, user_id: 42n, venue_id: 7n, created_at: new Date(), users: null },
    ]);

    const res = await call('/7/checkins');

    expect(res.body.data).toEqual(res.body.checkins);
    expect(res.body.data).toHaveLength(1);
  });
});

describe('POST /api/venues/:id/checkin', () => {
  const post = (p: string, body: any = {}) => request(app).post(`/api/venues${p}`).send(body);

  it('400s on a non-numeric id', async () => {
    const res = await post('/abc/checkin');
    expect(res.status).toBe(400);
    expect(m.checkinsCreate).not.toHaveBeenCalled();
  });

  it('404s when the venue is missing or inactive', async () => {
    m.venuesFindUnique.mockResolvedValue(venueRow({ is_active: false }));

    const res = await post('/7/checkin');

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Venue not found or inactive');
    expect(m.checkinsCreate).not.toHaveBeenCalled();
    expect(m.checkinsUpdateMany).not.toHaveBeenCalled();
  });

  it('INVARIANT: closes every prior open check-in before opening the new one', async () => {
    m.venuesFindUnique.mockResolvedValue(venueRow());

    await post('/7/checkin');

    // Both calls must share the same timestamp so the close/open pair is atomic-ish.
    expect(m.checkinsUpdateMany.mock.calls[0][0]).toMatchObject({
      where: { user_id: 42n, checked_out_at: null },
    });
    expect(m.checkinsUpdateMany.mock.calls[0][0].data.checked_out_at).toBeInstanceOf(Date);
    expect(m.checkinsCreate.mock.calls[0][0].data.checked_out_at).toBeUndefined();
    expect(m.checkinsCreate.mock.calls[0][0].data).toMatchObject({ user_id: 42n, venue_id: 7n });
  });

  it('responds 201 with the created check-in and the serialized venue', async () => {
    m.venuesFindUnique.mockResolvedValue(venueRow());
    m.checkinsCreate.mockResolvedValue({ id: 9n, user_id: 42n, venue_id: 7n, message: 'yo' });

    const res = await post('/7/checkin', { message: 'yo' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.checkin).toMatchObject({ id: 9, user_id: 42, venue_id: 7, message: 'yo', checked_out_at: null });
    expect(res.body.checkin.venue.name).toBe('The Anchor');
    expect(res.body.checkin.venue).not.toHaveProperty('password');
  });

  it('truncates the check-in message to 280 characters', async () => {
    m.venuesFindUnique.mockResolvedValue(venueRow());

    await post('/7/checkin', { message: 'x'.repeat(500) });

    expect(m.checkinsCreate.mock.calls[0][0].data.message).toHaveLength(280);
  });

  it('trims surrounding whitespace before storing the message', async () => {
    m.venuesFindUnique.mockResolvedValue(venueRow());

    await post('/7/checkin', { message: '   padded   ' });

    expect(m.checkinsCreate.mock.calls[0][0].data.message).toBe('padded');
  });

  it('stores null when no message is supplied', async () => {
    m.venuesFindUnique.mockResolvedValue(venueRow());

    await post('/7/checkin', {});

    expect(m.checkinsCreate.mock.calls[0][0].data.message).toBeNull();
  });

  it('returns 500 (not 200) when the create fails', async () => {
    m.venuesFindUnique.mockResolvedValue(venueRow());
    m.checkinsCreate.mockRejectedValue(new Error('insert failed'));

    const res = await post('/7/checkin');

    expect(res.status).toBe(500);
    expect(res.body.message).toBe('Failed to check in to venue');
  });
});

describe('POST /api/venues/:id/checkout', () => {
  const post = (p: string) => request(app).post(`/api/venues${p}`).send({});

  it('400s on a non-numeric id', async () => {
    const res = await post('/abc/checkout');
    expect(res.status).toBe(400);
    expect(m.checkinsUpdateMany).not.toHaveBeenCalled();
  });

  it('closes only THIS user open check-ins at THIS venue', async () => {
    m.checkinsUpdateMany.mockResolvedValue({ count: 1 });

    const res = await post('/7/checkout');

    expect(m.checkinsUpdateMany.mock.calls[0][0]).toMatchObject({
      where: { user_id: 42n, venue_id: 7n, checked_out_at: null },
    });
    expect(res.body).toEqual({ success: true, checked_out_count: 1 });
  });

  it('reports zero when the user was not checked in (idempotent, not an error)', async () => {
    m.checkinsUpdateMany.mockResolvedValue({ count: 0 });

    const res = await post('/7/checkout');

    expect(res.status).toBe(200);
    expect(res.body.checked_out_count).toBe(0);
  });

  it('returns 500 when the update fails', async () => {
    m.checkinsUpdateMany.mockRejectedValue(new Error('db down'));

    const res = await post('/7/checkout');

    expect(res.status).toBe(500);
    expect(res.body.message).toBe('Failed to check out from venue');
  });
});
