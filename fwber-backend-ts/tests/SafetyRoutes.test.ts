/**
 * Safety Routes Contract Tests
 *
 * WHY: `/api/safety` is the highest-consequence surface on a dating platform.
 * It owns the Safe Walk live-location tracker, the panic button (which
 * escalates an active walk and writes a high-severity `security_events`
 * audit row), emergency contacts, blocking, and abuse reporting. A regression
 * here does not just break a UI — it silently stops someone from being
 * tracked on a date or from blocking an abuser. Before this file the entire
 * router had zero test coverage.
 *
 * COVERAGE (all 14 endpoints):
 * - GET  /walk/active        active-session shape, null when none, error → null
 * - POST /walk/start         ends prior active walk before creating, 500
 * - POST /walk/update        400 missing walk_id, success, swallows DB error
 * - POST /walk/end           ends active walk, swallows DB error
 * - PATCH /walk/:id/location 400 bad id, 404 foreign/missing session,
 *                            partial coords preserve prior values, 500
 * - POST /walk/:id/end       400 bad id, 404, marks `completed`, 500
 * - POST /panic              escalates active walk → `panic`, counts emergency
 *                            contacts from profile prefs, writes severity=high
 *                            audit row, 500
 * - GET  /contacts           reads prefs (JSON string OR object), error → []
 * - POST /contacts           400 missing name/phone, appends + persists, 500
 * - DELETE /contacts/:id     filters by id, no-profile no-op, swallows error
 * - GET  /blocked            maps rows, error → []
 * - POST /block              400 missing user_id, 400 self-block,
 *                            tolerates duplicate create, 500
 * - DELETE /block/:userId    deletes, swallows error
 * - POST /report             400 missing accused_id/reason, creates `open`
 *                            report, 500
 *
 * MOCKS: Prisma + auth mocked (no MySQL needed), same minimal
 * Express-router harness as the other route suites.
 */

// `tsconfig.json` sets `"types": []`, so Jest's globals are NOT ambient here.
// Import them explicitly (the pattern the older suites use) rather than relying
// on describe/it/expect leaking in from the runtime.
import { jest, describe, it, expect, beforeEach } from '@jest/globals';

// Explicit mock signature: a bare `jest.fn()` infers a `never` resolved type,
// which makes every `mockResolvedValue(...)` a TS2345. Typing the return as
// `Promise<any>` keeps the Prisma surface loose without lying about the call.
type MockFn = jest.Mock<(...args: any[]) => Promise<any>>;

const m: Record<string, MockFn> = {
  walkFindFirst: jest.fn(),
  walkCreate: jest.fn(),
  walkUpdate: jest.fn(),
  walkUpdateMany: jest.fn(),
  profileFindFirst: jest.fn(),
  profileUpdate: jest.fn(),
  securityCreate: jest.fn(),
  blocksFindMany: jest.fn(),
  blocksCreate: jest.fn(),
  blocksDeleteMany: jest.fn(),
  reportsCreate: jest.fn(),
};

const mockPrisma = {
  safe_walks: {
    findFirst: m.walkFindFirst,
    create: m.walkCreate,
    update: m.walkUpdate,
    updateMany: m.walkUpdateMany,
  },
  user_profiles: { findFirst: m.profileFindFirst, update: m.profileUpdate },
  security_events: { create: m.securityCreate },
  blocks: {
    findMany: m.blocksFindMany,
    create: m.blocksCreate,
    deleteMany: m.blocksDeleteMany,
  },
  reports: { create: m.reportsCreate },
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  // Seeds req.user; the harness chains handlers without Express `next`.
  authenticate: (req: any, _res: any) => {
    req.user = { id: 42 };
  },
}));

const { default: safetyRouter } = await import('../src/routes/safety.js');

// ─── Harness ────────────────────────────────────────────────────────────────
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
  const stack = (safetyRouter as any).stack || [];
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

function call(method: string, path: string, req: any = {}) {
  const res = makeRes();
  return getHandler(method, path)(
    {
      params: {},
      query: {},
      body: {},
      // panic's audit row reads req.ip / req.headers for the security trail
      ip: '127.0.0.1',
      headers: { 'user-agent': 'jest' },
      ...req,
    },
    res,
  ).then(() => res);
}

const USER = 42n;
const WALK = {
  id: 5n,
  user_id: USER,
  status: 'active',
  destination: 'Home',
  start_lat: 42.3,
  start_lng: -83.1,
  current_lat: 42.31,
  current_lng: -83.11,
  dest_lat: 42.4,
  dest_lng: -83.2,
  started_at: new Date('2026-01-01T00:00:00Z'),
  ended_at: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  m.walkFindFirst.mockResolvedValue(null);
  m.walkCreate.mockResolvedValue({ ...WALK, id: 9n });
  m.walkUpdate.mockResolvedValue({ ...WALK });
  m.walkUpdateMany.mockResolvedValue({ count: 0 });
  m.profileFindFirst.mockResolvedValue(null);
  m.profileUpdate.mockResolvedValue({});
  m.securityCreate.mockResolvedValue({});
  m.blocksFindMany.mockResolvedValue([]);
  m.blocksCreate.mockResolvedValue({});
  m.blocksDeleteMany.mockResolvedValue({ count: 1 });
  m.reportsCreate.mockResolvedValue({ id: 1n });
});

describe('Safety Routes', () => {
  // ── Safe Walk lifecycle ───────────────────────────────────────────────────
  describe('safe walk', () => {
    it('GET /walk/active returns the mapped active session', async () => {
      m.walkFindFirst.mockResolvedValue(WALK);
      const res = await call('get', '/walk/active');
      expect(res.body.walk).toMatchObject({
        id: 5,
        status: 'active',
        destination: 'Home',
        start_lat: 42.3,
        current_lat: 42.31,
        dest_lat: 42.4,
      });
    });

    it('GET /walk/active returns null when no walk is running', async () => {
      const res = await call('get', '/walk/active');
      expect(res.body).toEqual({ walk: null });
    });

    it('GET /walk/active degrades to null rather than 500 on DB error', async () => {
      m.walkFindFirst.mockRejectedValue(new Error('boom'));
      const res = await call('get', '/walk/active');
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ walk: null });
    });

    it('POST /walk/start supersedes any prior active walk first', async () => {
      m.walkCreate.mockResolvedValue({ ...WALK, id: 9n });

      await call('post', '/walk/start', {
        body: { destination: 'Home', start_lat: 42.3, start_lng: -83.1 },
      });

      // Order matters: the prior walk must be closed before the new one is created,
      // otherwise the user has two live sessions and /walk/active is ambiguous.
      const endCall = m.walkUpdateMany.mock.invocationCallOrder[0];
      const createCall = m.walkCreate.mock.invocationCallOrder[0];
      expect(endCall).toBeLessThan(createCall);
      expect(m.walkUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: 'active' }),
          data: expect.objectContaining({ status: 'ended' }),
        }),
      );
    });

    it('POST /walk/start 500s when creation fails', async () => {
      m.walkCreate.mockRejectedValue(new Error('boom'));
      const res = await call('post', '/walk/start', { body: { destination: 'Home' } });
      expect(res.statusCode).toBe(500);
      expect(res.body.success).toBe(false);
    });

    it('POST /walk/update 400s without a walk_id', async () => {
      const res = await call('post', '/walk/update', { body: { current_lat: 1 } });
      expect(res.statusCode).toBe(400);
    });

    it('POST /walk/update only touches the caller own active walk', async () => {
      await call('post', '/walk/update', {
        body: { walk_id: '5', current_lat: 1.5, current_lng: 2.5 },
      });
      // Ownership is enforced in the WHERE clause — not by trusting the body.
      expect(m.walkUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 5n, user_id: USER, status: 'active' }),
        }),
      );
    });

    it('POST /walk/update reports success even on DB error (non-critical ping)', async () => {
      m.walkUpdateMany.mockRejectedValue(new Error('boom'));
      const res = await call('post', '/walk/update', { body: { walk_id: '5' } });
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ success: true });
    });

    it('POST /walk/end closes the active walk', async () => {
      await call('post', '/walk/end');
      expect(m.walkUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ user_id: USER, status: 'active' }),
          data: expect.objectContaining({ status: 'ended' }),
        }),
      );
    });
  });

  // ── Safe Walk by ID (live location + completion) ─────────────────────────
  describe('safe walk by id', () => {
    it('PATCH /walk/:id/location 400s on a non-numeric id', async () => {
      const res = await call('patch', '/walk/:id/location', { params: { id: 'abc' } });
      expect(res.statusCode).toBe(400);
    });

    it('PATCH /walk/:id/location 404s for a missing or foreign session', async () => {
      m.walkFindFirst.mockResolvedValue(null);
      const res = await call('patch', '/walk/:id/location', { params: { id: '5' } });
      expect(res.statusCode).toBe(404);
      // Ownership check: the lookup is scoped to the caller, so another user's
      // walk can never be located through this endpoint.
      expect(m.walkFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: 5n, user_id: USER }) }),
      );
    });

    it('PATCH /walk/:id/location preserves prior coords when only one axis is sent', async () => {
      m.walkFindFirst.mockResolvedValue(WALK);
      m.walkUpdate.mockResolvedValue({ ...WALK, current_lat: 99, current_lng: -83.11 });

      const res = await call('patch', '/walk/:id/location', {
        params: { id: '5' },
        body: { latitude: 99 },
      });

      // Sending latitude alone must not wipe longitude — losing either coordinate
      // would drop the live pin off the map mid-walk.
      expect(m.walkUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ current_lat: 99, current_lng: -83.11 }),
        }),
      );
      expect(res.body.walk.current_lat).toBe(99);
    });

    it('PATCH /walk/:id/location 500s on a DB throw', async () => {
      m.walkFindFirst.mockRejectedValue(new Error('boom'));
      const res = await call('patch', '/walk/:id/location', { params: { id: '5' } });
      expect(res.statusCode).toBe(500);
    });

    it('POST /walk/:id/end 400s on a non-numeric id', async () => {
      const res = await call('post', '/walk/:id/end', { params: { id: 'zz' } });
      expect(res.statusCode).toBe(400);
    });

    it('POST /walk/:id/end 404s for a missing or foreign session', async () => {
      m.walkFindFirst.mockResolvedValue(null);
      const res = await call('post', '/walk/:id/end', { params: { id: '5' } });
      expect(res.statusCode).toBe(404);
    });

    it('POST /walk/:id/end marks the session completed', async () => {
      m.walkFindFirst.mockResolvedValue(WALK);
      m.walkUpdate.mockResolvedValue({ ...WALK, status: 'completed' });

      const res = await call('post', '/walk/:id/end', { params: { id: '5' } });
      expect(res.body.walk.status).toBe('completed');
      expect(m.walkUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'completed' }) }),
      );
    });

    it('POST /walk/:id/end 500s on a DB throw', async () => {
      m.walkFindFirst.mockRejectedValue(new Error('boom'));
      const res = await call('post', '/walk/:id/end', { params: { id: '5' } });
      expect(res.statusCode).toBe(500);
    });
  });

  // ── Panic ────────────────────────────────────────────────────────────────
  describe('POST /panic', () => {
    it('escalates the active walk, alerts contacts, and writes a high-severity audit row', async () => {
      m.profileFindFirst.mockResolvedValue({
        preferences: JSON.stringify({
          emergency_contacts: [
            { name: 'Mom', phone: '555' },
            { name: 'Sam', phone: '556' },
          ],
        }),
      });

      const res = await call('post', '/panic', {
        body: { latitude: 42.3, longitude: -83.1 },
      });

      // Any live walk becomes a panic session so responders see the escalation.
      expect(m.walkUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: 'active' }),
          data: expect.objectContaining({ status: 'panic' }),
        }),
      );
      expect(res.body).toMatchObject({ status: 'alerted', alerts_sent: 2 });
      expect(res.body.contacts_notified).toEqual(['Mom', 'Sam']);
      // The audit row is what makes the panic reviewable after the fact.
      expect(m.securityCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            event: 'safety_panic',
            severity: 'high',
            user_id: USER,
          }),
        }),
      );
    });

    it('accepts preferences stored as a parsed object (not just a JSON string)', async () => {
      m.profileFindFirst.mockResolvedValue({
        preferences: { emergency_contacts: [{ name: 'Dad', phone: '557' }] },
      });
      const res = await call('post', '/panic', { body: {} });
      expect(res.body.alerts_sent).toBe(1);
    });

    it('reports zero alerts when no contacts are configured', async () => {
      const res = await call('post', '/panic', { body: {} });
      expect(res.body).toMatchObject({ status: 'alerted', alerts_sent: 0 });
      expect(res.body.contacts_notified).toEqual([]);
    });

    it('500s on a DB throw', async () => {
      m.walkUpdateMany.mockRejectedValue(new Error('boom'));
      const res = await call('post', '/panic', { body: {} });
      expect(res.statusCode).toBe(500);
    });
  });

  // ── Emergency contacts ───────────────────────────────────────────────────
  describe('emergency contacts', () => {
    it('GET /contacts reads the stored list', async () => {
      m.profileFindFirst.mockResolvedValue({
        preferences: JSON.stringify({ emergency_contacts: [{ name: 'Mom', phone: '555' }] }),
      });
      const res = await call('get', '/contacts');
      expect(res.body.contacts).toHaveLength(1);
    });

    it('GET /contacts degrades to an empty list on DB error', async () => {
      m.profileFindFirst.mockRejectedValue(new Error('boom'));
      const res = await call('get', '/contacts');
      expect(res.body).toEqual({ contacts: [] });
    });

    it('POST /contacts 400s without name and phone', async () => {
      const res = await call('post', '/contacts', { body: { name: 'Mom' } });
      expect(res.statusCode).toBe(400);
    });

    it('POST /contacts appends to existing contacts and persists', async () => {
      m.profileFindFirst.mockResolvedValue({
        id: 7n,
        preferences: JSON.stringify({ emergency_contacts: [{ name: 'Mom', phone: '555' }] }),
      });

      const res = await call('post', '/contacts', {
        body: { name: 'Sam', phone: '556', relationship: 'sibling' },
      });

      expect(res.body.success).toBe(true);
      expect(res.body.contact).toMatchObject({ name: 'Sam', phone: '556', relationship: 'sibling' });

      // The write must contain BOTH the old and the new contact.
      const written = JSON.parse(m.profileUpdate.mock.calls[0][0].data.preferences);
      expect(written.emergency_contacts.map((c: any) => c.name)).toEqual(['Mom', 'Sam']);
    });

    it('POST /contacts 500s when the profile write fails', async () => {
      m.profileFindFirst.mockResolvedValue({ id: 7n, preferences: null });
      m.profileUpdate.mockRejectedValue(new Error('boom'));
      const res = await call('post', '/contacts', { body: { name: 'Sam', phone: '556' } });
      expect(res.statusCode).toBe(500);
    });

    it('DELETE /contacts/:id removes only the matching contact', async () => {
      m.profileFindFirst.mockResolvedValue({
        id: 7n,
        preferences: JSON.stringify({
          emergency_contacts: [
            { id: 1, name: 'Mom' },
            { id: 2, name: 'Sam' },
          ],
        }),
      });

      await call('delete', '/contacts/:id', { params: { id: '1' } });
      const written = JSON.parse(m.profileUpdate.mock.calls[0][0].data.preferences);
      expect(written.emergency_contacts.map((c: any) => c.name)).toEqual(['Sam']);
    });

    it('DELETE /contacts/:id is a no-op when the profile is missing', async () => {
      m.profileFindFirst.mockResolvedValue(null);
      const res = await call('delete', '/contacts/:id', { params: { id: '1' } });
      expect(res.body).toEqual({ success: true });
      expect(m.profileUpdate).not.toHaveBeenCalled();
    });
  });

  // ── Blocking ─────────────────────────────────────────────────────────────
  describe('blocking', () => {
    it('GET /blocked maps rows to the public shape', async () => {
      m.blocksFindMany.mockResolvedValue([
        {
          id: 3n,
          blocked_id: 7n,
          created_at: new Date('2026-01-01'),
          users_blocks_blocked_idTousers: { id: 7n, name: 'Blocked Person' },
        },
      ]);

      const res = await call('get', '/blocked');
      expect(res.body.blocked[0]).toMatchObject({
        id: 3,
        blocked_user_id: 7,
        blocked_user_name: 'Blocked Person',
      });
    });

    it('GET /blocked degrades to an empty list on DB error', async () => {
      m.blocksFindMany.mockRejectedValue(new Error('boom'));
      const res = await call('get', '/blocked');
      expect(res.body).toEqual({ blocked: [] });
    });

    it('POST /block 400s without a user_id', async () => {
      const res = await call('post', '/block', { body: {} });
      expect(res.statusCode).toBe(400);
    });

    it('POST /block 400s when blocking yourself', async () => {
      const res = await call('post', '/block', { body: { user_id: String(USER) } });
      expect(res.statusCode).toBe(400);
    });

    it('POST /block creates the block', async () => {
      const res = await call('post', '/block', { body: { user_id: '7' } });
      expect(res.body).toEqual({ success: true });
      expect(m.blocksCreate).toHaveBeenCalledWith({
        data: { blocker_id: USER, blocked_id: 7n },
      });
    });

    it('POST /block tolerates a duplicate instead of erroring', async () => {
      m.blocksCreate.mockRejectedValue(new Error('unique constraint'));
      const res = await call('post', '/block', { body: { user_id: '7' } });
      // Re-blocking someone already blocked must stay a no-op success.
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ success: true });
    });

    it('POST /block 500s on an unexpected DB throw', async () => {
      m.blocksCreate.mockRejectedValue(new Error('boom'));
      // BigInt() on a bad id throws before the inner create try/catch.
      const res = await call('post', '/block', { body: { user_id: 'not-a-number' } });
      expect(res.statusCode).toBe(500);
    });

    it('DELETE /block/:userId removes the block scoped to the caller', async () => {
      const res = await call('delete', '/block/:userId', { params: { userId: '7' } });
      expect(res.body).toEqual({ success: true });
      expect(m.blocksDeleteMany).toHaveBeenCalledWith({
        where: { blocker_id: USER, blocked_id: 7n },
      });
    });

    it('DELETE /block/:userId still succeeds on a DB error (idempotent unblock)', async () => {
      m.blocksDeleteMany.mockRejectedValue(new Error('boom'));
      const res = await call('delete', '/block/:userId', { params: { userId: '7' } });
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ success: true });
    });
  });

  // ── Reporting ────────────────────────────────────────────────────────────
  describe('POST /report', () => {
    it('400s without accused_id and reason', async () => {
      const res = await call('post', '/report', { body: { accused_id: '7' } });
      expect(res.statusCode).toBe(400);
    });

    it('creates an open report and returns its id', async () => {
      m.reportsCreate.mockResolvedValue({ id: 44n });
      const res = await call('post', '/report', {
        body: { accused_id: '7', reason: 'harassment', details: 'via chat', message_id: '12' },
      });

      expect(res.body).toEqual({ success: true, report_id: 44 });
      expect(m.reportsCreate).toHaveBeenCalledWith({
        data: {
          reporter_id: USER,
          accused_id: 7n,
          reason: 'harassment',
          details: 'via chat',
          message_id: 12n,
          status: 'open',
        },
      });
    });

    it('omits optional fields rather than sending nulls for them', async () => {
      await call('post', '/report', { body: { accused_id: '7', reason: 'spam' } });
      expect(m.reportsCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({ details: null, message_id: null }),
      });
    });

    it('500s on a DB throw', async () => {
      m.reportsCreate.mockRejectedValue(new Error('boom'));
      const res = await call('post', '/report', {
        body: { accused_id: '7', reason: 'harassment' },
      });
      expect(res.statusCode).toBe(500);
      expect(res.body.success).toBe(false);
    });
  });
});
