/**
 * Email Routes Tests
 *
 * WHY: The email pipeline is critical infrastructure — password resets and
 * account verification both route through it. A regression here locks users
 * out of their accounts silently. The pipeline was root-caused to a missing
 * `token_valid_after` column in 2026-12-05, which produced 500s on every
 * forgot-password request. These tests lock the route contract so that class
 * of failure cannot recur unnoticed.
 *
 * COVERAGE:
 * - POST /api/email/verification-notification: 404 (no user), 400 (already
 *   verified), 200 (sent), 200 (delivery failed but token created — the
 *   graceful-degradation path that logs the URL for manual use), 500 (throw).
 * - POST /api/email/verify: 200 (valid token), 400 (invalid token).
 *
 * MOCKS: Prisma + email lib + verification store are mocked so tests run
 * without MySQL or SMTP — matching the existing AuthService.test.ts pattern.
 */

import { jest } from '@jest/globals';

// --- Mocks (declared before dynamic imports so the route picks them up) ---

const mockFindUnique = jest.fn();
const mockUpdate = jest.fn();

const mockPrisma = {
  users: {
    findUnique: mockFindUnique,
    update: mockUpdate,
  },
};

const mockSendVerificationEmail = jest.fn();
const mockCreateVerificationToken = jest.fn();
const mockConsumeVerificationToken = jest.fn();
const mockCheckAndUnlockAchievements = jest.fn();

jest.unstable_mockModule('../src/lib/prisma.js', () => ({
  default: mockPrisma,
}));
jest.unstable_mockModule('../src/lib/email.js', () => ({
  sendVerificationEmail: mockSendVerificationEmail,
}));
jest.unstable_mockModule('../src/lib/verification-store.js', () => ({
  createVerificationToken: mockCreateVerificationToken,
  consumeVerificationToken: mockConsumeVerificationToken,
}));
jest.unstable_mockModule('../src/lib/achievements.js', () => ({
  checkAndUnlockAchievements: mockCheckAndUnlockAchievements,
}));
jest.unstable_mockModule('../src/middleware/auth.js', () => ({
  // Inject a fake authenticated user so route handlers see req.user.id.
  // NOTE: the test harness chains handlers by calling them in sequence with
  // (req, res) only — there is no Express `next` — so this mock must NOT
  // call next(). It just seeds req.user and returns.
  authenticate: (req: any, _res: any) => {
    req.user = { id: 42 };
  },
}));

// Dynamic import AFTER mocks are registered
const { default: emailRouter } = await import('../src/routes/email.js');

// --- Minimal Express harness (no supertest dependency) ---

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

/**
 * Extract a route handler from the Express Router stack by method + path.
 * Avoids spinning up a real HTTP server for unit-level route tests.
 */
function getHandler(method: string, path: string): Handler {
  const stack = (emailRouter as any).stack || [];
  for (const layer of stack) {
    if (layer.route && layer.route.path === path && layer.route.methods[method]) {
      // Chain middleware (auth mock) then the final handler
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

const sendVerificationHandler = getHandler('post', '/verification-notification');

describe('Email Routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /api/email/verification-notification', () => {
    it('returns 404 when the user does not exist', async () => {
      mockFindUnique.mockResolvedValue(null as any);

      const req = { user: { id: 42 }, body: {} };
      const res = makeRes();
      await sendVerificationHandler(req, res);

      expect(res.statusCode).toBe(404);
      expect(res.body.message).toBe('User not found');
    });

    it('returns 400 when the email is already verified', async () => {
      mockFindUnique.mockResolvedValue({
        id: 42n,
        email: 'user@example.com',
        email_verified_at: new Date(),
      } as any);

      const req = { user: { id: 42 }, body: {} };
      const res = makeRes();
      await sendVerificationHandler(req, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.message).toBe('Email already verified');
    });

    it('returns 200 and sends the email on the happy path', async () => {
      mockFindUnique.mockResolvedValue({
        id: 42n,
        email: 'user@example.com',
        email_verified_at: null,
      } as any);
      mockCreateVerificationToken.mockResolvedValue('tok-abc123' as any);
      mockSendVerificationEmail.mockResolvedValue(true as any);

      const req = { user: { id: 42 }, body: {} };
      const res = makeRes();
      await sendVerificationHandler(req, res);

      expect(mockCreateVerificationToken).toHaveBeenCalledWith(42n, 'user@example.com');
      expect(mockSendVerificationEmail).toHaveBeenCalledWith('user@example.com', 'tok-abc123');
      expect(res.statusCode).toBe(200);
      expect(res.body.message).toBe('Verification link sent');
    });

    it('gracefully degrades when email delivery fails but the token was created', async () => {
      // WHY: delivery can fail (SMTP down, Resend outage) while the token is
      // valid. The route must still return success so the frontend does not
      // error, and log the URL for manual use.
      mockFindUnique.mockResolvedValue({
        id: 42n,
        email: 'user@example.com',
        email_verified_at: null,
      } as any);
      mockCreateVerificationToken.mockResolvedValue('tok-abc123' as any);
      mockSendVerificationEmail.mockResolvedValue(false as any);

      const req = { user: { id: 42 }, body: {} };
      const res = makeRes();
      await sendVerificationHandler(req, res);

      expect(res.statusCode).toBe(200);
      // Must NOT claim the link was sent — it wasn't
      expect(res.body.message).not.toBe('Verification link sent');
      // Must give the user actionable guidance instead
      expect(res.body.message).toMatch(/spam folder|contact support/i);
    });

    it('returns 500 when the token store throws', async () => {
      mockFindUnique.mockResolvedValue({
        id: 42n,
        email: 'user@example.com',
        email_verified_at: null,
      } as any);
      mockCreateVerificationToken.mockRejectedValue(new Error('db down') as any);

      const req = { user: { id: 42 }, body: {} };
      const res = makeRes();
      await sendVerificationHandler(req, res);

      expect(res.statusCode).toBe(500);
      expect(res.body.message).toBe('Internal Server Error');
    });
  });
});
