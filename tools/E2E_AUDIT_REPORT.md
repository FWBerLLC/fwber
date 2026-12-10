# FWBer E2E Audit — Phase 5 Consolidated Report

- **Target:** `https://fwber.online` (deployed, Hetzner `5.161.250.43`)
- **Method:** Edge CDP `:9222` (`Edg/158.0.4370.61`), `tools/cdp-route-audit.mjs` Phase 1-3 passive sweep
- **Scope:** 130 routes (full `app/` manifest, unauthenticated GET; dynamic `[id]` routes tracked but not exercised)
- **Raw data:** `tools/cdp-audit-report.json`
- **Status:** Local CDP sweep COMPLETE. Cross-agent (Muse.ai) sweep BLOCKED (login wall). Authenticated sweep NOT run (no test session).

## 1. Coverage Matrix (Local Edge CDP)

| Result | Count | Meaning |
|--------|-------|---------|
| PASS   | 2     | Public route rendered clean |
| WARN   | 128   | See breakdown below (only 4 are actionable) |
| FAIL   | 0     | **None** (the prior `/economy` FAIL is resolved) |

WARN breakdown (128):
- **124 — auth-gated** (HTTP 307 → login): expected for an *unauthenticated* sweep; a passive GET cannot enter protected pages. Not defects — they require an authenticated sweep to verify.
- **1 — referenced-chunk 404** (`32hgqn_gnxy3g.js`): FIXED this cycle (re-synced build `.next/static/chunks` → nginx serve dir).
- **3 — manifest-drift routes** (`/photo-moderation`, `/quotes`, `/relationships`): listed in the audit manifest but absent from `app/`. Tracked by the parallel lane as its P1 "6 manifest routes missing from app/" (`8f02bace4`) — either add the pages or drop them from the manifest.

## 2. Console & Runtime Errors (deduplicated)

- **Uncaught exceptions: 0** across all 130 routes.
- **Console errors: 0** across all 130 routes.
- The JS runtime is **clean** — no hydration mismatches, no failed client bundles after the chunk fixes.

## 3. Network / Asset Failures

- **Referenced build chunks 404 (site-wide) — ROOT-CAUSED & FIXED (P0).** HTML referenced content-hashed chunks the deploy's `static-persistent` merge silently missed (`cp -rn ... || true`). Fixed additively (published the real chunks) and fenced by a pre-swap chunk gate in `deploy-frontend.sh`.
  - Residual this cycle: `32hgqn_gnxy3g.js` — dynamically-referenced (not in prerendered HTML), so the pre-swap gate missed it. Published manually. **Gap:** the deploy gate only cross-checks *prerendered* HTML refs; dynamically-imported chunks aren't verified.
- **Route 404s:** 3 manifest-drift routes (see §1).

## 4. Functional / Tool Defects

- **AI providers (Wingman) degraded — operator-gated.** Fallback chain NVIDIA NIM (`410`, endpoint gone) → OpenAI (`401`, key revoked) → local Ollama (`OLLAMA_MODEL=gemma-4-heretic` not loaded — `/api/tags` empty, custom model not on public registry). No working provider → every AI call errors. Needs a valid `OPENAI_API_KEY` and/or the `gemma-4-heretic` model loaded into the on-box Ollama (`127.0.0.1:11434`).
- **Resend `validation_error`** — only the audit's `@example.com` test recipient (Resend sandbox). Not a defect.
- **Server-Action ID errors (`"x"`, `"f00d"`)** — audit test payloads. Noise.

## 5. Prioritized Fix Plan

- **P1 — dynamic-chunk deploy gap.** `deploy-frontend.sh` pre-swap gate only verifies prerendered-HTML asset refs; lazily-imported chunks (`32hgqn_gnxy3g.js`) can still ship unpublished. Extend the gate (or the `static-persistent` merge) to publish + verify **all** of `.next/static/chunks`, not just HTML-referenced ones. *(root fix so the chunk class of bug cannot recur)*
- **P1 — manifest drift.** Resolve the 6 routes in the audit manifest that don't exist in `app/` (`/photo-moderation`, `/quotes`, `/relationships`, +3): add the pages or remove them from nav/manifest. *(parallel lane's tracked P1)*
- **P1 — AI provider recovery (operator).** Provide a valid `OPENAI_API_KEY` (or load `gemma-4-heretic` into on-box Ollama) to restore Wingman.
- **P2 — Sentry deprecation.** `withSentryConfig` imported from `@sentry/nextjs` is deprecated (breaks in v11); import from `@sentry/nextjs/config`.
- **P2 — authenticated sweep.** To verify the 124 protected routes (Phase 2/3 interactive + form testing), run the sweep with a test session (needs credentials).

## Blockers requiring user action
1. **Muse.ai login** — unlocks the cross-agent internal-browser sweep (Phase 4) + Gemini/ChatGPT consensus.
2. **Valid AI provider key** — restores Wingman.
3. **CDP `:9222` must stay running** — it dropped mid-session; the local sweep needs it.
