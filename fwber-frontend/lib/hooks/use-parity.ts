'use client'

/**
 * useParity() — React hook over the parity/superior flag layer (lib/parity.ts).
 *
 * Gives every surface (web client, mobile, whitelabel pages) one consistent way to ask:
 *   - are we in parity skin (competitor look/function, superior hidden)?
 *   - should this superior feature be visible?
 *   - flip the master "superior mode" switch (or a single feature) at runtime.
 *
 * State lives in React for re-render-on-change and is persisted to localStorage so a toggle
 * survives reloads; it hydrates from env defaults on the server / first paint.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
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

export function useParity() {
  // start from env-defaults (server-safe); sync to runtime overrides after mount to avoid hydration skew
  const [state, setState] = useState<ParityState>(() => defaultParityState())

  useEffect(() => {
    setState(loadRuntimeOverrides())
  }, [])

  // persist whenever state changes (skip the very first render before hydration)
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => {
    setHydrated(true)
  }, [])
  useEffect(() => {
    if (hydrated) saveRuntimeOverrides(state)
  }, [state, hydrated])

  const show = useCallback(
    (feature: SuperiorFeature) => isSuperiorVisible(feature, state),
    [state],
  )

  const parity = isParitySkin(state)

  const setSuperiorMode = useCallback((on: boolean) => {
    setState((s) => ({ ...s, superiorMode: on }))
  }, [])

  const setParityMode = useCallback((on: boolean) => {
    setState((s) => ({ ...s, uiParityMode: on }))
  }, [])

  const toggleFeature = useCallback((feature: SuperiorFeature, on: boolean) => {
    setState((s) => ({
      ...s,
      superiorOverrides: { ...s.superiorOverrides, [feature]: on },
    }))
  }, [])

  const superior = useMemo(
    () => ({
      // convenience: visibility of every superior feature under current state
      ...Object.fromEntries(SUPERIOR_FEATURES.map((f) => [f, isSuperiorVisible(f, state)])),
    }),
    [state],
  ) as Record<SuperiorFeature, boolean>

  return {
    /** True when rendering the competitor-parity skin (superior features hidden). */
    parity,
    /** Master switch: reveal all superior features. */
    superiorMode: state.superiorMode,
    /** Whether a specific superior feature is visible right now. */
    show,
    /** Visibility map of all superior features. */
    superior,
    /** Flip the master "we can do much better" switch. */
    setSuperiorMode,
    /** Toggle parity skin on/off. */
    setParityMode,
    /** Toggle a single superior feature (per-feature override). */
    toggleFeature,
  }
}

export default useParity
