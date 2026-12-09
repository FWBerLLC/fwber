/**
 * useParity() — convenience re-export of the parity/superior hook.
 *
 * The single source of truth is `components/ParityProvider.tsx`, which owns the shared state via
 * context (so web, mobile, and whitelabel surfaces stay in sync). This module keeps the
 * `@/lib/hooks/use-parity` import path stable alongside the other feature hooks, but delegates to
 * the provider — do NOT add a second state implementation here.
 */

export { useParity, ParityProvider } from '@/components/ParityProvider'