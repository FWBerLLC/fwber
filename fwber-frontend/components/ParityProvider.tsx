'use client'

/**
 * ParityProvider — app-wide parity/superior state (PARITY_SPEC.md section 5).
 *
 * Owns the parity/superior flag state and exposes it through context so web, mobile, and whitelabel
 * surfaces share one source of truth (mirrors the ThemeProvider/useTheme pattern). State is seeded
 * from env defaults, hydrated from runtime overrides (localStorage / Cypress) after mount to avoid
 * SSR/client hydration skew, and persisted on change.
 *
 * Components call `useParity()` (below) to read `parity`, `show(feature)`, `superiorMode`, and the
 * toggles. The pure resolver lives in `lib/parity.ts` (unit-testable, dependency-free).
 */

import * as React from 'react'
import {
  defaultParityState,
  isParitySkin,
  isSuperiorVisible,
  loadRuntimeOverrides,
  saveRuntimeOverrides,
  SUPERIOR_FEATURES,
  type ParityState,
  type SuperiorFeature,
} from '@/lib/parity'

interface ParityContextValue {
  /** True when rendering the competitor-parity skin (superior features hidden). */
  parity: boolean
  /** Master switch: reveal all superior features (the "we can do much better" flip). */
  superiorMode: boolean
  /** Whether a specific superior feature is visible right now. */
  show: (feature: SuperiorFeature) => boolean
  /** Visibility map of every superior feature. */
  superior: Record<SuperiorFeature, boolean>
  /** Flip the master superior-mode switch. */
  setSuperiorMode: (on: boolean) => void
  /** Toggle the parity skin on/off. */
  setParityMode: (on: boolean) => void
  /** Per-feature override. */
  toggleFeature: (feature: SuperiorFeature, on: boolean) => void
}

const ParityContext = React.createContext<ParityContextValue | null>(null)

export function ParityProvider({ children }: { children: React.ReactNode }) {
  // env defaults on the server / first paint; swap to runtime overrides after mount
  const [state, setState] = React.useState<ParityState>(() => defaultParityState())
  const [hydrated, setHydrated] = React.useState(false)

  React.useEffect(() => {
    setState(loadRuntimeOverrides())
    setHydrated(true)
  }, [])

  React.useEffect(() => {
    if (hydrated) saveRuntimeOverrides(state)
  }, [state, hydrated])

  const value = React.useMemo<ParityContextValue>(() => {
    const show = (feature: SuperiorFeature) => isSuperiorVisible(feature, state)
    return {
      parity: isParitySkin(state),
      superiorMode: state.superiorMode,
      show,
      superior: Object.fromEntries(SUPERIOR_FEATURES.map((f) => [f, isSuperiorVisible(f, state)])) as Record<
        SuperiorFeature,
        boolean
      >,
      setSuperiorMode: (on: boolean) => setState((s) => ({ ...s, superiorMode: on })),
      setParityMode: (on: boolean) => setState((s) => ({ ...s, uiParityMode: on })),
      toggleFeature: (feature: SuperiorFeature, on: boolean) =>
        setState((s) => ({ ...s, superiorOverrides: { ...s.superiorOverrides, [feature]: on } })),
    }
  }, [state])

  return <ParityContext.Provider value={value}>{children}</ParityContext.Provider>
}

/** Read the shared parity/superior state. Must be used under a <ParityProvider>. */
export function useParity(): ParityContextValue {
  const ctx = React.useContext(ParityContext)
  if (!ctx) throw new Error('useParity must be used within a <ParityProvider>')
  return ctx
}