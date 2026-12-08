/**
 * AnalyticsRoutes.test.ts — contract tests for `src/routes/analytics.ts`
 *
 * WHY: 14 endpoints, the entire operator/admin observability surface
 * (FailedJobsTable, RealtimeMetrics, retention, moderation stats), previously
 * untested. The failed-jobs family is operator-gated state mutation, so it is
 * exactly where a silent defect does the most damage.
 *
 * FIXED THIS PASS (previously documented defects — see git history and HANDOFF.md):
 *
 *   1. `POST /failed-jobs/retry-all` and `POST /failed-jobs/:uuid/retry` used to
 *      delete the rows and return `{ success: true, retried: n }` without ever
 *      re-dispatching — an operator pressing "retry all" after an outage destroyed
 *      every payload while being told it succeeded. They now dispatch through
 *      `src/lib/job-dispatcher.ts` and delete ONLY rows that genuinely dispatched.
 *
 *   2. `POST /events` verified its optional Bearer token with
 *      `process.env.JWT_SECRET || 'secret'`. With the var unset, a token signed with
 *      the literal `secret` forged a `last_seen_at` heartbeat for any user id. It
 *      now fails closed and skips the heartbeat entirely.
 *
 *   3. `GET /moderation` returned hardcoded `ai_accuracy: 96.4`,
 *      `false_positive_rate: 2.1`, `average_review_time: 12` as real measurements.
 *      Those fields are now `null`; `human_review_rate` remains genuinely derived.
 *
 * MOCKING: follows the repo's ESM pattern — `jest.unstable_mockModule` then
 * `await import(...)` of the router. `jest.mock` does not work here.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';

type MockFn = jest.Mock<(...args: any[]) => Promise<any>>;

const m: Record<string, MockFn> = {
  usersFindUnique: jest.fn(),
  usersUpdate: jest.fn(),
  usersCount: jest.fn(),
  messagesCount: jest.fn(),
  reportsCount: jest.fn(),
  blocksCount: jest.fn(),
  failedCount: jest.fn(),
  failedFindMany: jest.fn(),
  failedFindUnique: jest.fn(),
  failedDelete: jest.fn(),
  failedDeleteMany: jest.fn(),
  slowFindMany: jest.fn(),
};

const mockPrisma = {
  users: { findUnique: m.usersFindUnique, update: m.usersUpdate, count: m.usersCount },
  messages: { count: m.messagesCount },
  reports: { count: m.reportsCount },
  blocks: { count: m.blocksCount },
  failed_jobs: {
    count: m.failedCount,
    findMany: m.failedFindMany,
    findUnique: m.failedFindUnique,
    delete: m.failedDelete,
    deleteMany: m.failedDeleteMany,
  },
  slow_requests: { findMany: m.slowFindMany },
};

jest.unstable_mockModule('../src/lib/prisma.js', () => ({
  default: mockPrisma,
  // The real `serialize` converts BigInt/Decimal to JSON-safe values; identity is
  // enough here because the fixtures below are already plain numbers/strings.
  serialize: (v: any) => v,
}));
jest.unstable_mockModule('../src/socket.js', () => ({ getIO: () => undefined }));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  authenticate: (req: any, _res: any, next: any) => { req.user = { id: '1', role: 'user' }; next(); },
}));

const { default: router } = await import('../src/routes/analytics.js');
const { registerDispatchHandler, clearDispatchHandlers } = await import('../src/lib/job-dispatcher.js');

const app = express();
app.use(express.json());
app.use('/api/analytics', router);

const JWT_SECRET = 'unit-test-secret';
const makeToken = (payload: object) => jwt.sign(payload as any, JWT_SECRET);

beforeEach(() => {
  jest.clearAllMocks();
  // Default: a non-operator user, so the operator gate is the thing under test.
  m.usersFindUnique.mockResolvedValue({ is_moderator: false, role: 'user' });
  m.usersUpdate.mockResolvedValue({});
  m.usersCount.mockResolvedValue(0);
  m.messagesCount.mockResolvedValue(0);
  m.reportsCount.mockResolvedValue(0);
  m.blocksCount.mockResolvedValue(0);
  m.failedCount.mockResolvedValue(0);
  m.failedFindMany.mockResolvedValue([]);
  m.failedFindUnique.mockResolvedValue(null);
  m.failedDelete.mockResolvedValue({});
  m.failedDeleteMany.mockResolvedValue({ count: 0 });
  m.slowFindMany.mockResolvedValue([]);
  process.env.JWT_SECRET = JWT_SECRET;
});

afterEach(() => {
  delete process.env.JWT_SECRET;
});

describe('POST /api/analytics/events (public beacon)', () => {
  it('is reachable WITHOUT auth and answers 202', async () => {
    const res = await request(app).post('/api/analytics/events').send({ event: 'page_view' });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ success: true, accepted: 1 });
  });

  it('counts batched events and accepts an empty body as zero', async () => {
    const batch = await request(app).post('/api/analytics/events')
      .send({ session_id: 's1', events: [{ event: 'a' }, { event: 'b' }, { event: 'c' }] });
    expect(batch.body.accepted).toBe(3);

    const empty = await request(app).post('/api/analytics/events').send({});
    expect(empty.body.accepted).toBe(0);
  });

  it('ignores an expired/anonymous token on a public beacon (still 202)', async () => {
    const res = await request(app)
      .post('/api/analytics/events')
      .set('Authorization', 'Bearer not-a-real-token')
      .send({ event: 'page_view' });

    expect(res.status).toBe(202);
    expect(m.usersUpdate).not.toHaveBeenCalled();
  });

  it('touches last_seen_at from a valid Bearer token', async () => {
    const res = await request(app)
      .post('/api/analytics/events')
      .set('Authorization', `Bearer ${makeToken({ id: '7' })}`)
      .send({ event: 'page_view' });

    expect(res.status).toBe(202);
    expect(m.usersUpdate).toHaveBeenCalledTimes(1);
    expect(m.usersUpdate.mock.calls[0][0]).toMatchObject({ where: { id: 7n }, data: expect.anything() });
  });

  it('FIXED: fails CLOSED when JWT_SECRET is unset — a forged "secret" token is ignored', async () => {
    delete process.env.JWT_SECRET;

    // The old code verified against `process.env.JWT_SECRET || 'secret'`, so this
    // token signed with the literal string "secret" forged a heartbeat for any
    // chosen user id. It now must be ignored entirely.
    const forged = jwt.sign({ id: '999' } as any, 'secret');
    const res = await request(app)
      .post('/api/analytics/events')
      .set('Authorization', `Bearer ${forged}`)
      .send({ event: 'page_view' });

    // The public beacon still accepts the page-view ...
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ success: true, accepted: 1 });
    // ... but no privileged side effect happens without a trusted secret.
    expect(m.usersUpdate).not.toHaveBeenCalled();
  });

  it('skips the heartbeat for venue-role tokens', async () => {
    await request(app)
      .post('/api/analytics/events')
      .set('Authorization', `Bearer ${makeToken({ id: '5', role: 'venue' })}`)
      .send({ event: 'page_view' });

    expect(m.usersUpdate).not.toHaveBeenCalled();
  });

  it('throttles the heartbeat to one write per user per 60s', async () => {
    const token = makeToken({ id: '3' });
    await request(app).post('/api/analytics/events').set('Authorization', `Bearer ${token}`).send({ event: 'a' });
    await request(app).post('/api/analytics/events').set('Authorization', `Bearer ${token}`).send({ event: 'b' });
    await request(app).post('/api/analytics/events').set('Authorization', `Bearer ${token}`).send({ event: 'c' });

    expect(m.usersUpdate).toHaveBeenCalledTimes(1);
  });
});

describe('operator gate (failed-jobs family)', () => {
  const asOperator = () => m.usersFindUnique.mockResolvedValue({ is_moderator: true, role: 'user' });

  it.each([
    ['get', '/failed-jobs'],
    ['post', '/failed-jobs/retry-all'],
    ['post', '/failed-jobs/flush'],
  ])('%s %s rejects a non-operator with 403', async (verb, path) => {
    const res = await (request(app) as any)[verb](`/api/analytics${path}`).send({});
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Operator access required');
    // The gate must fire before any mutation.
    expect(m.failedDeleteMany).not.toHaveBeenCalled();
  });

  it('accepts role=admin even without is_moderator', async () => {
    m.usersFindUnique.mockResolvedValue({ is_moderator: false, role: 'admin' });
    const res = await request(app).get('/api/analytics/failed-jobs');
    expect(res.status).toBe(200);
  });

  it('accepts role=moderator even without is_moderator', async () => {
    m.usersFindUnique.mockResolvedValue({ is_moderator: false, role: 'moderator' });
    const res = await request(app).get('/api/analytics/failed-jobs');
    expect(res.status).toBe(200);
  });

  it('rejects role=user with is_moderator=false', async () => {
    m.usersFindUnique.mockResolvedValue({ is_moderator: false, role: 'user' });
    const res = await request(app).get('/api/analytics/failed-jobs');
    expect(res.status).toBe(403);
  });

  it('pages failed jobs 25 at a time and maps the row shape', async () => {
    asOperator();
    m.failedCount.mockResolvedValue(30);
    m.failedFindMany.mockResolvedValue([
      { id: 1n, uuid: 'u-1', connection: 'redis', queue: 'default', payload: '{}', exception: 'boom', failed_at: new Date('2026-01-01T00:00:00Z') },
    ]);

    const res = await request(app).get('/api/analytics/failed-jobs?page=2');

    expect(m.failedFindMany.mock.calls[0][0]).toMatchObject({ skip: 25, take: 25, orderBy: { failed_at: 'desc' } });
    expect(res.body).toMatchObject({ current_page: 2, last_page: 2, total: 30 });
    expect(res.body.data[0]).toMatchObject({ id: 1, uuid: 'u-1', connection: 'redis', queue: 'default' });
    expect(res.body.data[0].failed_at).toBe('2026-01-01T00:00:00.000Z');
  });

  it('falls back to an empty page when the query throws', async () => {
    asOperator();
    m.failedCount.mockRejectedValue(new Error('db down'));

    const res = await request(app).get('/api/analytics/failed-jobs');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ data: [], current_page: 1, last_page: 1, total: 0 });
  });
});

describe('failed-jobs mutations (FIXED: a job is deleted only after a real re-dispatch)', () => {
  const asOperator = () => m.usersFindUnique.mockResolvedValue({ is_moderator: true, role: 'user' });

  beforeEach(() => clearDispatchHandlers());

  it('PRESERVES every job when no dispatch handler is registered (the old code deleted them)', async () => {
    asOperator();
    m.failedFindMany.mockResolvedValue([
      { id: 1n, uuid: 'u-1', connection: 'redis', queue: 'default', payload: '{"a":1}', exception: 'x' },
      { id: 2n, uuid: 'u-2', connection: 'redis', queue: 'default', payload: '{"a":2}', exception: 'x' },
    ]);

    const res = await request(app).post('/api/analytics/failed-jobs/retry-all').send({});

    // NOTHING is destroyed. This is the whole point of the fix.
    expect(m.failedDeleteMany).not.toHaveBeenCalled();
    expect(m.failedDelete).not.toHaveBeenCalled();
    expect(res.body).toMatchObject({ success: false, retried: 0, preserved: 2 });
    expect(res.body.errors).toHaveLength(2);
    expect(res.body.errors[0]).toContain('No dispatch handler is registered');
  });

  it('deletes a job only after the handler actually succeeds', async () => {
    asOperator();
    m.failedFindMany.mockResolvedValue([
      { id: 1n, uuid: 'u-1', connection: 'redis', queue: 'default', payload: '{"a":1}', exception: 'x' },
    ]);
    const handler = jest.fn<(job: any) => void>();
    registerDispatchHandler('redis', handler);

    const res = await request(app).post('/api/analytics/failed-jobs/retry-all').send({});

    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'u-1', payload: '{"a":1}' }));
    expect(m.failedDelete).toHaveBeenCalledWith({ where: { uuid: 'u-1' } });
    expect(res.body).toMatchObject({ success: true, retried: 1, preserved: 0 });
  });

  it('PARTIAL: deletes only the dispatched rows and reports the rest as preserved', async () => {
    asOperator();
    m.failedFindMany.mockResolvedValue([
      { id: 1n, uuid: 'u-ok', connection: 'redis', queue: 'default', payload: '{}', exception: 'x' },
      { id: 2n, uuid: 'u-bad', connection: 'redis', queue: 'default', payload: '{}', exception: 'x' },
    ]);
    registerDispatchHandler('redis', (job) => {
      if (job.uuid === 'u-bad') throw new Error('broker refused it');
    });

    const res = await request(app).post('/api/analytics/failed-jobs/retry-all').send({});

    expect(m.failedDelete).toHaveBeenCalledTimes(1);
    expect(m.failedDelete).toHaveBeenCalledWith({ where: { uuid: 'u-ok' } });
    expect(res.body).toMatchObject({ success: false, retried: 1, preserved: 1 });
    expect(res.body.errors[0]).toContain('broker refused it');
  });

  it('is a clean no-op when there are no failed jobs', async () => {
    asOperator();
    m.failedFindMany.mockResolvedValue([]);

    const res = await request(app).post('/api/analytics/failed-jobs/retry-all').send({});

    expect(m.failedDeleteMany).not.toHaveBeenCalled();
    expect(res.body).toMatchObject({ success: true, retried: 0, preserved: 0 });
  });

  it('single "retry" returns 502 and KEEPS the row when dispatch is impossible', async () => {
    asOperator();
    m.failedFindUnique.mockResolvedValue({ id: 1n, uuid: 'u-1', connection: 'redis', queue: 'default', payload: '{"job":"kept"}', exception: 'x' });

    const res = await request(app).post('/api/analytics/failed-jobs/u-1/retry').send({});

    expect(res.status).toBe(502);
    expect(res.body).toMatchObject({ success: false, uuid: 'u-1', preserved: true });
    // The payload was NOT discarded.
    expect(m.failedDelete).not.toHaveBeenCalled();
  });

  it('single "retry" deletes only after the handler succeeds', async () => {
    asOperator();
    m.failedFindUnique.mockResolvedValue({ id: 1n, uuid: 'u-1', connection: 'redis', queue: 'default', payload: '{}', exception: 'x' });
    registerDispatchHandler('redis', jest.fn<(job: any) => void>());

    const res = await request(app).post('/api/analytics/failed-jobs/u-1/retry').send({});

    expect(m.failedDelete).toHaveBeenCalledWith({ where: { uuid: 'u-1' } });
    expect(res.body).toEqual({ success: true, uuid: 'u-1', preserved: false });
  });

  it('single "retry" keeps the row when the handler THROWS (never propagate into a delete)', async () => {
    asOperator();
    m.failedFindUnique.mockResolvedValue({ id: 1n, uuid: 'u-1', connection: 'redis', queue: 'default', payload: '{}', exception: 'x' });
    registerDispatchHandler('redis', () => { throw new Error('queue down'); });

    const res = await request(app).post('/api/analytics/failed-jobs/u-1/retry').send({});

    expect(res.status).toBe(502);
    expect(res.body.message).toContain('queue down');
    expect(res.body.preserved).toBe(true);
    expect(m.failedDelete).not.toHaveBeenCalled();
  });

  it('404s a single "retry" for an unknown uuid without touching the table', async () => {
    asOperator();
    m.failedFindUnique.mockResolvedValue(null);

    const res = await request(app).post('/api/analytics/failed-jobs/nope/retry').send({});

    expect(res.status).toBe(404);
    expect(m.failedDelete).not.toHaveBeenCalled();
  });

  it('deletes a single job by uuid', async () => {
    asOperator();
    m.failedFindUnique.mockResolvedValue({ id: 1n, uuid: 'u-1' });

    const res = await request(app).delete('/api/analytics/failed-jobs/u-1');

    expect(m.failedDelete).toHaveBeenCalledWith({ where: { uuid: 'u-1' } });
    expect(res.body).toEqual({ success: true, uuid: 'u-1' });
  });

  it('404s a delete for an unknown uuid', async () => {
    asOperator();
    m.failedFindUnique.mockResolvedValue(null);

    const res = await request(app).delete('/api/analytics/failed-jobs/nope');

    expect(res.status).toBe(404);
    expect(m.failedDelete).not.toHaveBeenCalled();
  });

  it('flush deletes all and reports the real deleted count', async () => {
    asOperator();
    m.failedDeleteMany.mockResolvedValue({ count: 12 });

    const res = await request(app).post('/api/analytics/failed-jobs/flush').send({});

    expect(res.body).toEqual({ success: true, deleted: 12, flushed: 12 });
  });

  it('returns 500 (not 200) when flush fails', async () => {
    asOperator();
    m.failedDeleteMany.mockRejectedValue(new Error('db down'));

    const res = await request(app).post('/api/analytics/failed-jobs/flush').send({});

    expect(res.status).toBe(500);
    expect(res.body.message).toBe('Failed to flush jobs');
  });
});

describe('GET /api/analytics/moderation', () => {
  it('derives resolved/pending from real counters', async () => {
    m.reportsCount.mockImplementation(async (args?: any) => (args?.where ? 2 : 10));
    m.blocksCount.mockResolvedValue(3);

    const res = await request(app).get('/api/analytics/moderation');

    expect(res.body.total_reports).toBe(10);
    expect(res.body.pending_review).toBe(2);
    expect(res.body.resolved).toBe(8);
    expect(res.body.total_blocks).toBe(3);
    expect(res.body.human_review_rate).toBe(80);
  });

  it('FIXED: reports null for unmeasured AI quality metrics instead of invented constants', async () => {
    m.reportsCount.mockResolvedValue(0);
    m.blocksCount.mockResolvedValue(0);

    const res = await request(app).get('/api/analytics/moderation');

    // These used to be hardcoded constants (96.4 / 2.1 / 12) rendered to admins as
    // real telemetry. Nothing in this system measures them, so they are now null
    // and the dashboard renders an em-dash rather than a fabricated number.
    expect(res.body.ai_accuracy).toBeNull();
    expect(res.body.false_positive_rate).toBeNull();
    expect(res.body.average_review_time).toBeNull();
    // human_review_rate IS genuinely derived, so it stays numeric.
    expect(res.body.human_review_rate).toBe(100);
  });

  it('reports 100% human review rate and an empty category list when there are no reports', async () => {
    m.reportsCount.mockResolvedValue(0);
    m.blocksCount.mockResolvedValue(0);

    const res = await request(app).get('/api/analytics/moderation');

    expect(res.body.human_review_rate).toBe(100);
    expect(res.body.top_flagged_categories).toEqual([]);
  });

  it('degrades to a zeroed shape rather than 500ing when a counter throws', async () => {
    m.reportsCount.mockRejectedValue(new Error('db down'));
    m.blocksCount.mockRejectedValue(new Error('db down'));

    const res = await request(app).get('/api/analytics/moderation');

    expect(res.status).toBe(200);
    expect(res.body.total_reports).toBe(0);
    expect(res.body.resolved).toBe(0);
  });
});

describe('GET /api/analytics/realtime', () => {
  it('exposes system + activity metrics with a message rate', async () => {
    m.usersCount.mockImplementation(async (args?: any) => {
      const w = args?.where?.last_seen_at?.gte?.getTime?.() ?? 0;
      return w > Date.now() - 6 * 60 * 1000 ? 5 : 20;
    });
    m.messagesCount.mockResolvedValue(100);

    const res = await request(app).get('/api/analytics/realtime');

    expect(res.body.online_now).toBe(5);
    expect(res.body.active_today).toBe(20);
    // 100 messages over the 5-minute window -> 20/min
    expect(res.body.messages_per_minute).toBe(20);
    expect(typeof res.body.system_load).toBe('number');
    expect(typeof res.body.memory_usage).toBe('number');
  });

  it('never divides by zero and survives a datastore outage', async () => {
    m.usersCount.mockRejectedValue(new Error('db down'));
    m.messagesCount.mockRejectedValue(new Error('db down'));

    const res = await request(app).get('/api/analytics/realtime');

    expect(res.status).toBe(200);
    expect(res.body.messages_per_minute).toBe(0);
    expect(res.body.online_now).toBe(0);
  });
});

describe('GET /api/analytics/retention', () => {
  it('computes weekly/monthly retention percentages', async () => {
    m.usersCount.mockImplementation(async (args?: any) => {
      const w = args?.where?.last_seen_at?.gte?.getTime?.() ?? 0;
      if (w > Date.now() - 8 * 24 * 60 * 60 * 1000) return 25; // weekly
      if (w > Date.now() - 31 * 24 * 60 * 60 * 1000) return 50; // monthly
      return 100; // total
    });

    const res = await request(app).get('/api/analytics/retention');

    expect(res.body).toMatchObject({ total_users: 100, weekly_active: 25, monthly_active: 50, weekly_retention: 25, monthly_retention: 50 });
  });

  it('reports 0% retention (not NaN) when there are no users', async () => {
    m.usersCount.mockResolvedValue(0);

    const res = await request(app).get('/api/analytics/retention');

    expect(res.body.weekly_retention).toBe(0);
    expect(res.body.monthly_retention).toBe(0);
    expect(Number.isNaN(res.body.weekly_retention)).toBe(false);
  });
});
