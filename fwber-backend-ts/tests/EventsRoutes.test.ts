/**
 * EventsRoutes.test.ts — contract tests for `src/routes/events.ts`
 *
 * WHY: 9 endpoints behind `/events` (list, create, detail, RSVP, invitations),
 * zero prior coverage. RSVP state is the social core of the feature and has two
 * behaviours worth pinning hard:
 *
 *   1. RSVP is NOT an upsert. The handler does `findFirst` then `update` OR
 *      `create`, because (per its own comment) Prisma's upsert did not handle the
 *      composite uniqueness reliably. That makes the read-then-write window a
 *      deliberate, documented trade-off — if someone "simplifies" it back to
 *      `upsert`, that is a decision, not a cleanup.
 *   2. `DELETE /:id/rsvp` answers `not_attending` even when the delete THROWS.
 *      The catch block returns the same body as the success path, so a failed
 *      un-RSVP is indistinguishable from a successful one. Pinned as the known
 *      pattern it is.
 *
 * Also pinned: create-time validation, the auto-RSVP of the creator as
 * `attending` (which makes `attendees_count: 1` at birth), the RSVP status enum
 * boundary, and the default start/end window.
 *
 * MOCKING: repo ESM pattern — `jest.unstable_mockModule` then `await import(...)`.
 * `jest.mock` does not work under this setup.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import request from 'supertest';
import express from 'express';

type MockFn = jest.Mock<(...args: any[]) => Promise<any>>;

const m: Record<string, MockFn> = {
  eventsCreate: jest.fn(),
  eventsFindUnique: jest.fn(),
  eventsFindMany: jest.fn(),
  attendeesCreate: jest.fn(),
  attendeesFindFirst: jest.fn(),
  attendeesUpdate: jest.fn(),
  attendeesDeleteMany: jest.fn(),
  attendeesCount: jest.fn(),
};

const mockPrisma = {
  events: { create: m.eventsCreate, findUnique: m.eventsFindUnique, findMany: m.eventsFindMany },
  event_attendees: {
    create: m.attendeesCreate,
    findFirst: m.attendeesFindFirst,
    update: m.attendeesUpdate,
    deleteMany: m.attendeesDeleteMany,
    count: m.attendeesCount,
  },
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req: any, _res: any, next: any) => { req.user = { id: '42', role: 'user' }; next(); },
}));

const { default: router } = await import('../src/routes/events.js');

const app = express();
app.use(express.json());
app.use('/api/events', router);

const call = (verb: 'get' | 'post' | 'delete', p: string, body?: any) => {
  const r = (request(app) as any)[verb](`/api/events${p}`);
  return body === undefined ? r : r.send(body);
};

const VALID = { title: 'Board Game Night', description: 'Fun', location_name: 'The Anchor' };
const EVENT_ROW = {
  id: 5n,
  title: 'Board Game Night',
  description: 'Fun',
  type: 'standard',
  location_name: 'The Anchor',
  latitude: 42.3314,
  longitude: -83.0458,
  starts_at: new Date('2026-06-01T18:00:00Z'),
  ends_at: new Date('2026-06-01T19:00:00Z'),
  max_attendees: 20,
  price: null,
  token_cost: null,
  created_by_user_id: 42n,
  status: 'upcoming',
};

beforeEach(() => {
  jest.clearAllMocks();
  m.eventsCreate.mockResolvedValue(EVENT_ROW);
  m.eventsFindUnique.mockResolvedValue(EVENT_ROW);
  m.eventsFindMany.mockResolvedValue([]);
  m.attendeesCreate.mockResolvedValue({ id: 1n });
  m.attendeesFindFirst.mockResolvedValue(null);
  m.attendeesUpdate.mockResolvedValue({ id: 1n });
  m.attendeesDeleteMany.mockResolvedValue({ count: 1 });
  m.attendeesCount.mockResolvedValue(1);
});

describe('POST /api/events (create)', () => {
  it('400s when title, description or location_name is missing', async () => {
    expect((await call('post', '/', { description: 'd', location_name: 'l' })).status).toBe(400);
    expect((await call('post', '/', { title: 't', location_name: 'l' })).status).toBe(400);
    expect((await call('post', '/', { title: 't', description: 'd' })).status).toBe(400);
    expect(m.eventsCreate).not.toHaveBeenCalled();
  });

  it('defaults type to "standard" and lat/lng to 0', async () => {
    await call('post', '/', VALID);

    expect(m.eventsCreate.mock.calls[0][0].data).toMatchObject({
      type: 'standard',
      latitude: 0,
      longitude: 0,
      status: 'upcoming',
    });
  });

  it('defaults starts_at to now and ends_at to one hour later', async () => {
    const before = Date.now();
    await call('post', '/', VALID);

    const data = m.eventsCreate.mock.calls[0][0].data;
    const startsAt = new Date(data.starts_at).getTime();
    const endsAt = new Date(data.ends_at).getTime();

    expect(startsAt).toBeGreaterThanOrEqual(before - 1000);
    // Documented default window: +3600000ms.
    expect(endsAt - startsAt).toBe(3600000);
  });

  it('honours supplied starts_at/ends_at and numeric fields', async () => {
    await call('post', '/', {
      ...VALID,
      type: 'meetup',
      latitude: 42.5,
      longitude: -83.1,
      starts_at: '2026-06-01T18:00:00Z',
      ends_at: '2026-06-01T21:00:00Z',
      max_attendees: 50,
      price: 10,
      token_cost: 5,
    });

    expect(m.eventsCreate.mock.calls[0][0].data).toMatchObject({
      type: 'meetup',
      latitude: 42.5,
      longitude: -83.1,
      max_attendees: 50,
      price: 10,
      token_cost: 5,
    });
  });

  it('INVARIANT: auto-RSVPs the creator as `attending`, so the event starts at 1', async () => {
    const res = await call('post', '/', VALID);

    expect(m.attendeesCreate).toHaveBeenCalledWith({
      data: { event_id: 5n, user_id: 42n, status: 'attending' },
    });
    expect(res.body.attendees_count).toBe(1);
  });

  it('returns the event with BigInt values reduced to numbers', async () => {
    const res = await call('post', '/', VALID);

    expect(res.body).toMatchObject({
      id: 5,
      title: 'Board Game Night',
      latitude: 42.3314,
      longitude: -83.0458,
      created_by_user_id: 42,
      max_attendees: 20,
      price: null,
      token_cost: null,
    });
  });

  it('returns 500 with the failure details when the create throws', async () => {
    m.eventsCreate.mockRejectedValue(new Error('db down'));

    const res = await call('post', '/', VALID);

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Failed to create event');
    expect(res.body.details).toBe('db down');
  });
});

describe('POST /api/events/:id/rsvp', () => {
  it('404s when the event does not exist', async () => {
    m.eventsFindUnique.mockResolvedValue(null);

    const res = await call('post', '/99/rsvp', { status: 'attending' });

    expect(res.status).toBe(404);
    expect(m.attendeesCreate).not.toHaveBeenCalled();
    expect(m.attendeesUpdate).not.toHaveBeenCalled();
  });

  it('400s on a status outside the attending/maybe/declined enum', async () => {
    for (const status of ['going', '', 'CANCELLED', 'maybe!']) {
      const res = await call('post', '/5/rsvp', { status });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Invalid RSVP status');
    }
    expect(m.attendeesCreate).not.toHaveBeenCalled();
    expect(m.attendeesUpdate).not.toHaveBeenCalled();
  });

  it.each(['attending', 'maybe', 'declined'])('accepts the valid status "%s"', async (status) => {
    const res = await call('post', '/5/rsvp', { status });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'RSVP updated', status });
  });

  it('defaults the status to "attending" when the body omits it', async () => {
    const res = await call('post', '/5/rsvp', {});

    expect(res.body.status).toBe('attending');
  });

  it('NOT AN UPSERT: updates the existing row instead of creating a duplicate', async () => {
    m.attendeesFindFirst.mockResolvedValue({ id: 77n, event_id: 5n, user_id: 42n, status: 'maybe' });

    await call('post', '/5/rsvp', { status: 'attending' });

    expect(m.attendeesUpdate).toHaveBeenCalledWith({ where: { id: 77n }, data: { status: 'attending' } });
    expect(m.attendeesCreate).not.toHaveBeenCalled();
  });

  it('creates a fresh row when the user has no prior RSVP', async () => {
    m.attendeesFindFirst.mockResolvedValue(null);

    await call('post', '/5/rsvp', { status: 'maybe' });

    expect(m.attendeesCreate).toHaveBeenCalledWith({
      data: { event_id: 5n, user_id: 42n, status: 'maybe' },
    });
    expect(m.attendeesUpdate).not.toHaveBeenCalled();
  });

  it('scopes the existing-RSVP lookup to this exact event + user pair', async () => {
    m.attendeesFindFirst.mockResolvedValue(null);

    await call('post', '/5/rsvp', {});

    expect(m.attendeesFindFirst.mock.calls[0][0]).toMatchObject({
      where: { event_id: 5n, user_id: 42n },
    });
  });

  it('returns 500 when the write fails', async () => {
    m.attendeesFindFirst.mockRejectedValue(new Error('db down'));

    const res = await call('post', '/5/rsvp', {});

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Failed to RSVP');
  });
});

describe('DELETE /api/events/:id/rsvp', () => {
  it('removes only this user\'s RSVP for this event', async () => {
    const res = await call('delete', '/5/rsvp');

    expect(m.attendeesDeleteMany).toHaveBeenCalledWith({
      where: { event_id: 5n, user_id: 42n },
    });
    expect(res.body).toEqual({ message: 'RSVP removed', status: 'not_attending' });
  });

  it('DOCUMENTED PATTERN: reports "RSVP removed" even when the delete THROWS', async () => {
    m.attendeesDeleteMany.mockRejectedValue(new Error('db down'));

    const res = await call('delete', '/5/rsvp');

    // The catch block returns the same body as the success path, so a failed
    // un-RSVP is indistinguishable from a successful one. Pinned so a change is
    // deliberate rather than an accidental regression.
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'RSVP removed', status: 'not_attending' });
  });
});

describe('router-level auth', () => {
  it('every route is individually guarded (no router.use, no unguarded path)', () => {
    // This router attaches `authenticate` per route rather than router-wide, so
    // the honest assertion is that NO route handler is registered without it.
    const layers = (router as any).stack.filter((l: any) => l.route);
    expect(layers.length).toBeGreaterThan(0);
    for (const layer of layers) {
      const handlers = layer.route.stack.map((s: any) => s.name);
      expect(handlers).toContain('authenticate');
    }
  });
});
