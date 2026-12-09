import request from 'supertest';
import { jest, describe, it, expect, beforeEach, afterAll } from '@jest/globals';

// ============================================================================
// Regression test for the /api catch-all (v2.3.132).
//
// WHY THIS EXISTS: until v2.3.132 the catch-all in src/index.ts answered
// `200 {"success":true}` for ANY unmounted POST/PUT/PATCH/DELETE and `200 []`
// for unknown GETs. That meant a typo'd refund / cancel / delete-account /
// redeem / token-transfer path reported SUCCESS to the user while doing
// nothing at all — a silent write failure that was indistinguishable from a
// real 200 in logs, metrics and monitoring. It also made static
// orphaned-endpoint analysis of this repo unreliable, because a mistyped call
// looked like it worked.
//
// These tests pin the three behaviours that must stay distinct:
//   1. unknown MUTATIONS  -> 404 (never fake success)
//   2. unknown GETs       -> 200 [] (read-only widgets must not crash)
//   3. scanner probes     -> 404 (anti-reconnaissance, must not regress)
//
// We import the REAL app rather than a hand-built one, so that a future edit
// to the actual catch-all is caught here rather than silently drifting.
// ============================================================================

(BigInt.prototype as any).toJSON = function () { return Number(this); };

// The real index.ts imports every router, which all reach for the shared
// prisma client and the realtime layer at module scope. Mock both at the
// source so importing the app has no side effects. The catch-all never
// touches either — these stubs exist only to satisfy import-time bindings.
const mockPrisma: any = new Proxy({}, {
	get: (_t, _prop) => new Proxy({}, {
		get: () => jest.fn(async () => null),
	}),
	apply: () => jest.fn(async () => null),
});
/* eslint-disable @typescript-eslint/no-unused-vars */
// The mock factories below must declare EVERY named export of the module they
// replace. ESM verifies named imports at link time, so omitting one fails the
// whole suite with "does not provide an export named 'x'" — the exports are
// referenced implicitly by other modules, not by this file. Do not remove them
// to satisfy no-unused-vars.
jest.unstable_mockModule('../src/lib/prisma.js', () => ({
	default: mockPrisma,
	// Real module also exports these helpers; a mock missing them fails at
	// link time with "does not provide an export named ...".
	withConnectionPool: jest.fn((url: string | undefined) => url),
	serialize: jest.fn((obj: any) => obj),
	sanitizeUser: jest.fn((obj: any) => obj),
}));
jest.unstable_mockModule('../src/socket.js', () => ({
	getIO: jest.fn(() => null),
	setupSocketIO: jest.fn(),
	pushToUser: jest.fn(),
	pushMatchNotification: jest.fn(),
	pushNotification: jest.fn(),
}));
jest.unstable_mockModule('../src/services/MaintenanceService.js', () => ({
	isTransientDatabaseConnectivityError: jest.fn(() => false),
	MaintenanceService: { performMaintenance: jest.fn(async () => undefined) },
}));

process.env.NODE_ENV = 'test';
const { default: app } = await import('../src/index.js');

// Importing the real index pulls in sentry/prisma/email, some of which keep
// async handles alive, so Jest would otherwise hang after the run completes.
// The app exposes `close()` precisely for teardown.
afterAll(() => {
	(app as any).close?.();
});

describe('/api catch-all — unmounted routes (regression, v2.3.132)', () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	// ---- 1. Unknown MUTATIONS must never report fake success ----------------
	it.each([
		['POST', '/api/definitely-not-a-real-endpoint'],
		['PUT', '/api/another/fake/thing'],
		['PATCH', '/api/v1/ghost/write'],
		['DELETE', '/api/wallet/nope/nope/nope'],
	])('%s %s returns 404, never 200 success', async (method, path) => {
		const res = await (request(app) as any)
			[method.toLowerCase() as 'post'](path)
			.send({ amount: 100 });

		// The whole point: a client must NOT be able to read this as success.
		expect(res.status).toBe(404);
		expect(res.body?.success).not.toBe(true);
		expect(res.body.error).toBe('Not found');
	});

	it('unknown mutation response names the method and path for debuggability', async () => {
		const res = await (request(app) as any).post('/api/definitely-not-a-real-endpoint').send({});
		expect(res.status).toBe(404);
		expect(res.body.method).toBe('POST');
		expect(res.body.path).toBe('/api/definitely-not-a-real-endpoint');
	});

	it('unknown mutation is not cacheable (a retry must re-hit the server)', async () => {
		const res = await (request(app) as any).post('/api/definitely-not-a-real-endpoint').send({});
		expect(res.status).toBe(404);
		expect(String(res.headers['cache-control'] || '')).toContain('no-store');
	});

	// ---- 2. Unknown GETs must keep returning [] so widgets do not crash -----
	it.each([
		'/api/thisdoesnotexist',
		'/api/safety/nope',
		'/api/verification/nope',
		'/api/matches/nope',
	])('GET %s returns 200 with [] (read-only widgets keep working)', async (path) => {
		const res = await (request(app) as any).get(path);
		expect(res.status).toBe(200);
		expect(res.body).toEqual([]);
	});

	it('HEAD is treated as a read: returns 200, not 404', async () => {
		const res = await (request(app) as any).head('/api/thisdoesnotexist');
		expect(res.status).toBe(200);
	});

	// ---- 3. Scanner probes must keep returning a real 404 ------------------
	it.each([
		'/api/.env',
		'/api/.git/config',
		'/api/wp-admin',
		'/api/backup.sql',
	])('GET %s (scanner probe) returns 404 with no-store', async (path) => {
		const res = await (request(app) as any).get(path);
		expect(res.status).toBe(404);
		expect(res.body.error).toBe('Not found');
		expect(String(res.headers['cache-control'] || '')).toContain('no-store');
	});

	it('a scanner probe with a mutating method is still a 404, not fake success', async () => {
		const res = await (request(app) as any).post('/api/.env').send({});
		expect(res.status).toBe(404);
		expect(res.body?.success).not.toBe(true);
	});

	// ---- Guard the distinction between the three branches -------------------
	it('mutations and reads diverge: same unknown path, different contract', async () => {
		const read = await (request(app) as any).get('/api/unknown-branch-check');
		const write = await (request(app) as any).post('/api/unknown-branch-check').send({});

		expect(read.status).toBe(200);
		expect(read.body).toEqual([]);
		expect(write.status).toBe(404);
		expect(write.body?.success).not.toBe(true);
	});
});
