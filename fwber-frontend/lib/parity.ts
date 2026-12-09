/**
 * Parity / Superior-mode flag layer.
 *
 * Realizes PARITY_SPEC.md §5. The default customer-facing UI renders in **parity mode** — only the
 * elements that match the standard competing dating products, in their look/function. FWBer's
 * superior/unique features are **preserved but hidden behind flags**, revealed by the master
 * `superiorMode` switch (or per-feature). Nothing is deleted; visibility is gated.
 *
 * Override resolution (most → least specific):
 *   1. runtime toggle (localStorage / admin / Cypress window override)
 *   2. per-feature superior flag  (show('aiAvatars'))
 *   3. superiorMode master switch (reveals all superior features)
 *   4. uiParityMode default        (ON = hide superior features)
 *   5. NEXT_PUBLIC_* env default
 *
 * This module is pure + dependency-free so it is unit-testable and usable from web, mobile, and
 * whitelabel pages alike. `useParity()` (lib/hooks/use-parity.ts) wraps it for React components.
 */

const parseBoolean = (value: string | undefined, fallback = false): boolean => {
  if (typeof value === 'undefined') return fallback
  const normalized = value.trim().toLowerCase()
  return ['1', 'true', 'yes', 'on'].includes(normalized)
    ? true
    : ['0', 'false', 'no', 'off'].includes(normalized)
      ? false
      : fallback
}

/**
 * FWBer features that are superior-to or unique-versus the competition. Each is hidden behind the
 * parity gate by default. Keep this registry in sync with PARITY_SPEC.md §4.2.
 */
export const SUPERIOR_FEATURES = [
  'aiAvatars',            // anti-catfish AI-generated avatars (competitors show real photos)
  'compatibilityMatching',// value/personality geometric-mean compatibility + match-% (vs bare swipe)
  'fuzzyZkLocation',      // fuzzy location + ZK proximity proofs (vs "2 mi away")
  'noRejectionModel',     // unilateral Follow/Interested, mutual-interest-only, no pending/reject
  'localPulse',           // ephemeral hyper-local vibe feed (unique)
  'wingmanAi',            // proactive AI nudges + conversation assists
  'zkIdentity',           // ZK identity verification (stronger than photo-verify)
  'ghostSafety',          // ghost mode, AR ghost nav, safe-walk, panic
  'tokenEconomy',         // token ledger, Solana wallet, bounties, gifts (vs simple boosts)
  'intimacyTiers',        // relationship tiers + photo/face-reveal gates + confessional mode
] as const

export type SuperiorFeature = (typeof SUPERIOR_FEATURES)[number]

/**
 * uiParityMode: ON (default) = render only competitor-matched elements; superior features hidden.
 * superiorMode: master switch; when ON it reveals every superior feature (the "we can do much
 * better" flip). A per-feature override beats the master switch.
 */
export interface ParityState {
  uiParityMode: boolean
  superiorMode: boolean
  superiorOverrides: Partial<Record<SuperiorFeature, boolean>>
}

/** Build the default state from env vars (NEXT_PUBLIC_UI_PARITY_MODE / NEXT_PUBLIC_SUPERIOR_MODE). */
export function defaultParityState(): ParityState {
  return {
    // parity is the default posture unless explicitly disabled
    uiParityMode: parseBoolean(process.env.NEXT_PUBLIC_UI_PARITY_MODE, true),
    superiorMode: parseBoolean(process.env.NEXT_PUBLIC_SUPERIOR_MODE, false),
    superiorOverrides: {},
  }
}

/** Whether a superior feature should be visible under a given state. */
export function isSuperiorVisible(feature: SuperiorFeature, state: ParityState): boolean {
  const override = state.superiorOverrides[feature]
  if (typeof override === 'boolean') return override
  // superiorMode reveals all superior features regardless of parity posture
  if (state.superiorMode) return true
  // in parity mode, superior features are hidden; outside parity mode they are shown
  return !state.uiParityMode
}

/** The parity skin itself is shown whenever we are NOT in full-superior mode. */
export function isParitySkin(state: ParityState): boolean {
  return state.uiParityMode && !state.superiorMode
}

/**
 * Runtime override store. Lets a user/admin (or Cypress via `window.__PARITY_OVERRIDES__`) flip
 * flags at runtime without a redeploy. Mirrors the existing feature-flag Cypress override pattern.
 */
const RUNTIME_KEY = 'fwber.parity.overrides'

export function loadRuntimeOverrides(): ParityState {
  const base = defaultParityState()
  if (typeof window === 'undefined') return base
  try {
    const cypress = (window as any).__PARITY_OVERRIDES__
    const raw = cypress ?? window.localStorage.getItem(RUNTIME_KEY)
    const parsed = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : {}
    return {
      uiParityMode: typeof parsed.uiParityMode === 'boolean' ? parsed.uiParityMode : base.uiParityMode,
      superiorMode: typeof parsed.superiorMode === 'boolean' ? parsed.superiorMode : base.superiorMode,
      superiorOverrides: { ...base.superiorOverrides, ...(parsed.superiorOverrides ?? {}) },
    }
  } catch {
    return base
  }
}

export function saveRuntimeOverrides(state: ParityState): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(
      RUNTIME_KEY,
      JSON.stringify({
        uiParityMode: state.uiParityMode,
        superiorMode: state.superiorMode,
        superiorOverrides: state.superiorOverrides,
      }),
    )
  } catch {
    /* storage unavailable — overrides stay in-memory for the session */
  }
}

/**
 * Shared parity gate for launcher-hub card lists (Studio, Economy, Spaces, ...).
 *
 * Keeps ONE predicate implementation across every surface instead of each page re-deriving
 * "visible unless gated" logic: an item with no superior gate is always shown; a gated item shows
 * only when its feature passes `isSuperiorVisible` via the `show` callback from `useParity()`.
 *
 * `featureOf` is an accessor so hubs can declare gates inline (a `superior` field) or from a
 * separate href -> flag map (Spaces' original shape) without changing card data.
 */
export function filterSuperior<T>(
  items: readonly T[],
  show: (feature: SuperiorFeature) => boolean,
  featureOf: (item: T) => SuperiorFeature | undefined,
): T[] {
  return items.filter((item) => {
    const feature = featureOf(item)
    return !feature || show(feature)
  })
}
