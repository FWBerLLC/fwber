# Dual-Agent E2E Audit — fwber.online (2026-12-09)

> **Phase 5 consolidated deliverable** for the dual-agent audit directive: Local Edge CDP sweep (`tools/cdp-route-audit.mjs`, evidence `tools/cdp-audit-report.json`) cross-verified against the Muse.ai internal-browser sweep (thread `f4d3a268`, run tonight 6:50–6:57 PM EST, fresh cloud session, never logged in, site v2.3.136).
> **Rule:** Muse findings are quoted verbatim; local findings carry the console/network internals Muse's tooling honestly could not observe ("this browser tooling exposes no raw console or network log, so nothing was invented").

---

## 1. Coverage matrix (Local Edge CDP vs Muse.ai Internal Browser)

Local scope = 130 codebase routes (passive GET sweep, anonymous). Muse scope = public-reachable routes + gates (its manifest matched our route families; no account created by design).

| Surface group | Local Edge CDP | Muse.ai | Notes |
|---|---|---|---|
| Public pages (/, /login, /register, /terms, /events, /help*) | PASS | PASS (2 minor logo overlaps) | Consistent |
| Account-gated routes (dashboard, messages, matches, friends, …) | PASS (fetch-below-gate, v2.3.136) | **WARN: split-brain** — 24 routes flash blank starfield ~2s → /login; **8 routes render a fake "Signed in" shell** | Complementary detection: local sweep logs console/network only; Muse caught the UI auth-state bug |
| Local-Pulse family (/local-pulse, /proximity-chatrooms, /audio-rooms, /bulletin-boards, /pulse) | PASS (gates restructured) | PASS — "proper in-page 'Authentication Required' gates" (2 of them); /audio-rooms blank-flash WARN | Consistent |
| Admin / merchant interiors | PASS (gated) | WARN blank-shell→login (gate behavior only — no account) | Consistent |
| /events/create | WARN (anon 401 fetches — fixed in v2.3.137 via use-groups guard) | **WARN: "authz gap — serves its full creation form to anonymous users"** | Cross-agent value: local fixed the fetch layer, Muse proves the FORM itself is ungated |
| /marketplace | **FAIL — anon 401 `GET /api/marketplace/nearby`** (lane's "fetch always runs" change) | not tested (not in dispatched manifest families) | Local-only finding |
| /chatrooms | WARN (401 categories — fixed in v2.3.137) | WARN — "~8s to empty state" + geolocation failure judged environment-specific | Consistent |
| Console/network internals | 130 routes covered (401s, exceptions, Log entries) | **GAP — honestly disclosed** | Local sweep carries this section |
| Logged-in surfaces (settings beyond 3 probed, wingman tools, billing, registration completion) | n/a (anonymous sweep) | **GAP — honest, by design** ("no account was created") | Needs a QA account for full closure |

**Muse FAILs cross-verified as non-defects:** `/wingman/conversation-coach` and `/help/getting-started` were **guessed URLs, not site links** — verified against the source: `getting-started` is a *category id* in `app/help/page.tsx` (its real article slugs `create-account`, `profile-setup`, `avatars`, `dashboard-guide` all exist in the `app/help/[slug]/page.tsx` registry), and `conversation-coach` is a real **help** article at `/help/conversation-coach`, not a wingman route. **Zero broken links found.** (Initial read of the grep suggested a dead help link; the registry check corrected it before publication.)

## 2. Console & runtime errors (deduplicated, local CDP only)

- **401 storm class (anonymous)** — resolved progressively: stale-chunk asset 404s (P0, v2.3.135), fetch-above-gate 401s (v2.3.136, 15 routes), account-data hook 401s (v2.3.137, 8 hooks). Remaining known: `/api/marketplace/nearby` (lane's change).
- **`GeolocationPositionError`** on /events + /pulse = audit-browser permission auto-block (environment artifact, both agents independently judged geolocation failures environment-specific). P2 polish: demote to info like the lane's marketplace fix.
- No uncaught exceptions, no hydration mismatch signatures in the local sweep at v2.3.136.

## 3. Network / API / cloud function failures

- `GET /api/marketplace/nearby?radius_m=5000` → 401 for anonymous on /marketplace (P1, other lane's surface).
- WebSocket: Muse observed the header **"Realtime off" on every app-shell page** — "the websocket never connects in this session" (its signed-out context). Local sweep saw no WS handshake failures. Treat as P1 state-visibility bug (badge should not render a scary permanent "off" for anonymous users).
- Muse's cloud context showed no CORS/cookie SameSite discrepancies vs local — clean.

## 4. Functional / UI defects (Muse verbatim, in its own words)

> Fake authenticated state — "User / Signed in" + Log out on 8 routes in a never-logged-in session, while siblings redirect correctly. Route-inconsistent gating.
> That "Log out" button is a silent no-op — the fake session can't be exited via the UI.
> "Realtime off" still in the header everywhere.
> Header profile search is a silent no-op (typed payload + Enter: nothing).
> Header overlap: "Realtime off" clipped by the search input ("altime off"); logo overlaps headings on /forgot-password and /events.
> ~20 gated routes flash a blank starfield ~2s with no "redirecting" message.
> /events/create ungated (authz).
> /rate-my-pussy: empty sections, no empty-state copy, "Refresh Feed" does nothing visible.
> /chatrooms ~8s to empty state — slowest observed.

Affected: `/photos`, `/wallet`, `/safety`, `/help`, `/help/create-account`, `/help/conversation-coach`, `/help/roasts-hypes`, `/rate-my-pussy` (fake signed-in).

**Muse's Dec-5 regression verdict (verbatim):** "spinners FIXED · /safety loaders FIXED · getting-started article FIXED (moved, old slug 404s) · fake 'Signed in' STILL PRESENT · 'Realtime off' STILL PRESENT. … The P0 hydration hang is genuinely dead."

## 5. Prioritized fix plan

| Pri | Defect | Responsible (best current attribution) | Fix |
|---|---|---|---|
| **P1** | Split-brain auth shell: 8 routes render "User / Signed in" for a never-logged-in session | `lib/auth-context.tsx` initial-state / dev-token probe path | Anonymous must never resolve to `isAuthenticated`; add a regression test asserting the signed-out render state |
| **P1** | "Log out" is a silent no-op on those routes | `lib/auth-context.tsx` `logout()` + header wiring | Make logout always clear session keys + redirect, even from the fake state |
| **P1** | `/events/create` serves its full creation form to anonymous users | `app/events/create/page.tsx` | Wrap in `ProtectedRoute` (fetch layer already gated in v2.3.137) |
| **P1** | Header profile search = silent no-op | `components/AppHeader.tsx` `ProfileSearch` wiring | **Coordinate with the other lane — they hold uncommitted AppHeader changes.** Either wire the submit handler or drop the control (zero-ambiguity rule) |
| **P1** | "Realtime off" badge on every anonymous page | `components/realtime/PresenceComponents.tsx` (`ConnectionStatusBadge`) | Hide or neutralize for anonymous sessions |
| **P2** | ~20 gated routes flash blank starfield ~2s without explanation | gate pages (`ProtectedRoute` spinner copy) | "Redirecting to sign-in…" copy on the loading state |
| **P2** | /marketplace anonymous 401 (local sweep) | `lib/api/marketplace.ts` callers (lane's surface — hand off) | token-gate `getNearbyItems` fetch (`enabled: !!token` pattern) |
| **P2** | Header clipping ("altime off"), logo overlaps on /forgot-password + /events | header CSS + those two pages | spacing fix |
| **P2** | /rate-my-pussy: no empty-state copy, "Refresh Feed" invisible action | `app/rate-my-pussy/page.tsx` | explanatory empty states (aligns with the v2.3.136 quiet-degrade work) |
| **P2** | Geolocation-denial console noise on /events + /pulse | those pages' location effects | demote-to-info (mirror lane's marketplace fix) |
| **P2** | /chatrooms ~8s to empty state | chatrooms list hook | investigate query waterfall; `staleTime`/parallel fetch |

## 6. Open gaps (both agents agree)

1. **Logged-in surface coverage** — needs a dedicated QA account (both sweeps ran anonymous by design; billing/deletes/PANIC/registration completion excluded).
2. **Muse console/network blind spot** — its tooling exposes no raw logs; local CDP sweep must carry every console/network assertion (done).
3. `/marketplace` was outside Muse's dispatched manifest — next dispatch must include it + `/merchant/*` interiors.