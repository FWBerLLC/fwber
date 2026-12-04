# Current-Stack Security Check — 2026-12-04

**Scope:** the fwber surface that is actually deployed today (Next.js frontend in
`fwber-frontend/`, TypeScript backend in `fwber-backend-ts/`, Rust geo service).
Lightweight config-level pass, not a full audit.

**Why this exists:** `PRODUCTION_SECURITY_AUDIT.md` in this folder covers the
**archived PHP backend** (`ARCHIVE_v1_8_php_legacy/fwber-backend/`, audited
2026-01-01). Its recommendations are moot for the current stack. This file is
the current-stack record until a full audit is commissioned.

## Findings

| Check | Result | Evidence |
|---|---|---|
| Secrets hygiene | ✅ clean | No live key values in any tracked file — only placeholders (`sk_live_xxxxx`, `sk_live_YOUR`, `sk_test_xxx`). Tracked env files are all `*.example` variants. |
| Rate limiting | ✅ present on auth | `fwber-backend-ts/src/lib/rateLimit.ts`; `createRateLimiter` imported by `routes/auth.ts` (line 11) and used in analytics/moderation routes. |
| Security headers | ✅ configured | `fwber-frontend/next.config.js` sets `Strict-Transport-Security` (167), `Content-Security-Policy` (171), `X-Frame-Options: SAMEORIGIN` (175). CSP actively maintained (DiceBear added to `img-src` on 2026-12-03). |

## Open items (carried from the 2026-01 audit, still relevant in spirit)

- ✅ **Token revocation / logout endpoint — IMPLEMENTED 2026-12-04** (was unverified,
  then found missing: 30-day JWTs with zero revocation). `users.token_valid_after`
  cutoff (raw ALTER on local dev DB — see note), middleware rejects tokens issued
  before it, `POST /api/auth/logout` bumps it (kills all sessions for the user).
  Verified: tsc clean, jest 55 suites / 246 tests pass.
  **Deploy note:** the live DB needs the same column: `ALTER TABLE users ADD COLUMN
  token_valid_after DATETIME NULL` (nullable additive — safe).
- ⚠️ **Error tracking (Sentry or equivalent)** — no evidence found in this pass.
- 🔧 The medium/low tiers of the old audit (secrets manager, dependency scanning,
  MFA, RBAC) apply to the current stack equally and remain future work.

## Recommendation

Commission a full audit of the TS/Rust stack before the next marketing push;
treat the 2026-01 PHP audit as historical reference only. (Business doctrine:
security is exempt from the signature-sprint freeze.)
