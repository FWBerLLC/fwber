'use client'

/**
 * ParityToggle — the visible "switch" between the competitor-parity skin and FWBer's advanced mode.
 *
 * Per PARITY_SPEC.md, the default view matches competing products (standard); flipping to Advanced
 * reveals every superior/unique feature. This control makes that switch tangible in the UI. It also
 * lists each superior feature so a user (or QA) can toggle one at a time. Styled after ThemeToggle
 * (same dropdown primitives, hydration-safe `mounted` guard).
 */

import * as React from 'react'
import { Eye, Layers, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useParity } from '@/components/ParityProvider'
import { SUPERIOR_FEATURES, type SuperiorFeature } from '@/lib/parity'

const LABELS: Record<SuperiorFeature, string> = {
  aiAvatars: 'AI avatars (anti-catfish)',
  compatibilityMatching: 'Compatibility matching',
  fuzzyZkLocation: 'Fuzzy / ZK location',
  noRejectionModel: 'No-rejection follow model',
  localPulse: 'Local Pulse feed',
  wingmanAi: 'Wingman AI',
  zkIdentity: 'ZK identity verification',
  ghostSafety: 'Ghost & advanced safety',
  tokenEconomy: 'Token economy & wallet',
  intimacyTiers: 'Relationship / intimacy tiers',
}

export function ParityToggle() {
  const { parity, superiorMode, superior, setSuperiorMode, toggleFeature } = useParity()
  const [mounted, setMounted] = React.useState(false)
  React.useEffect(() => setMounted(true), [])

  if (!mounted) {
    return (
      <Button variant="ghost" size="icon" disabled>
        <Layers className="h-[1.2rem] w-[1.2rem]" aria-hidden="true" />
        <span className="sr-only">Toggle interface mode</span>
      </Button>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative min-h-[44px] min-w-[44px]">
          {parity ? (
            <Layers className="h-[1.2rem] w-[1.2rem]" aria-hidden="true" />
          ) : (
            <Sparkles className="h-[1.2rem] w-[1.2rem]" aria-hidden="true" />
          )}
          <span className="sr-only">Toggle interface mode</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>
          <span className="flex items-center gap-2">
            <Eye className="h-4 w-4" aria-hidden="true" />
            Interface mode
          </span>
        </DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          checked={!superiorMode}
          onCheckedChange={(on) => setSuperiorMode(!on)}
        >
          Standard — match competitors
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={superiorMode} onCheckedChange={setSuperiorMode}>
          Advanced — show everything we do better
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Advanced features</DropdownMenuLabel>
        {SUPERIOR_FEATURES.map((feature) => (
          <DropdownMenuCheckboxItem
            key={feature}
            checked={superior[feature]}
            onCheckedChange={(on) => toggleFeature(feature, on)}
          >
            {LABELS[feature]}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default ParityToggle