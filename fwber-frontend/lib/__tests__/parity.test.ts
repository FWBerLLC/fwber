/**
 * Contract tests for lib/parity.ts — the parity/superior flag layer (PARITY_SPEC.md §5).
 *
 * Zero-dep harness: Node's built-in `node --test` with native TypeScript type stripping
 * (the frontend has no jest/vitest; Cypress covers e2e only). Run with:
 *   node --test --experimental-strip-types lib/__tests__/parity.test.ts
 * The module is pure + dependency-free by design precisely so this works on web, mobile and
 * whitelabel surfaces alike.
 *
 * Pinned contracts:
 *  - parity is the DEFAULT posture (uiParityMode ON unless env says otherwise)
 *  - superior features are HIDDEN by default (nothing superior leaks into the standard view)
 *  - override resolution order: per-feature override > superiorMode > uiParityMode > env
 *  - the superior registry matches PARITY_SPEC.md §4.2 (no silent additions/removals)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SUPERIOR_FEATURES,
  defaultParityState,
  filterSuperior,
  isSuperiorVisible,
  type ParityState,
} from '../parity.ts'

test('default state: parity ON, superior mode OFF', () => {
  const s = defaultParityState()
  assert.equal(s.uiParityMode, true, 'uiParityMode defaults ON (parity-by-default)')
  assert.equal(s.superiorMode, false, 'superiorMode defaults OFF (the flip is deliberate)')
  assert.deepEqual(s.superiorOverrides, {})
})

test('every superior feature is hidden by default', () => {
  const s = defaultParityState()
  for (const f of SUPERIOR_FEATURES) {
    assert.equal(isSuperiorVisible(f, s), false, `${f} must be hidden in the default view`)
  }
})

test('superiorMode master switch reveals every superior feature', () => {
  const s: ParityState = { ...defaultParityState(), superiorMode: true }
  for (const f of SUPERIOR_FEATURES) {
    assert.equal(isSuperiorVisible(f, s), true, `${f} must appear in superior mode`)
  }
})

test('per-feature override beats the master switch both ways', () => {
  const base = defaultParityState()
  // master ON, feature forced OFF => hidden
  const hidden: ParityState = {
    ...base,
    superiorMode: true,
    superiorOverrides: { localPulse: false },
  }
  assert.equal(isSuperiorVisible('localPulse', hidden), false)
  assert.equal(isSuperiorVisible('aiAvatars', hidden), true, 'other features follow master')
  // master OFF, feature forced ON => visible
  const shown: ParityState = {
    ...base,
    superiorMode: false,
    superiorOverrides: { wingmanAi: true },
  }
  assert.equal(isSuperiorVisible('wingmanAi', shown), true)
  assert.equal(isSuperiorVisible('localPulse', shown), false, 'other features stay hidden')
})

test('leaving parity mode shows superior features even without superiorMode', () => {
  const s: ParityState = { ...defaultParityState(), uiParityMode: false }
  for (const f of SUPERIOR_FEATURES) {
    assert.equal(isSuperiorVisible(f, s), true, `${f} visible outside parity posture`)
  }
})

test('superior registry matches PARITY_SPEC.md §4.2 (10 features, stable names)', () => {
  assert.deepEqual([...SUPERIOR_FEATURES], [
    'aiAvatars',
    'compatibilityMatching',
    'fuzzyZkLocation',
    'noRejectionModel',
    'localPulse',
    'wingmanAi',
    'zkIdentity',
    'ghostSafety',
    'tokenEconomy',
    'intimacyTiers',
  ])
})

test('env defaults honor NEXT_PUBLIC_* overrides (parse semantics)', () => {
  const origParity = process.env.NEXT_PUBLIC_UI_PARITY_MODE
  const origSuperior = process.env.NEXT_PUBLIC_SUPERIOR_MODE
  try {
    process.env.NEXT_PUBLIC_UI_PARITY_MODE = 'false'
    process.env.NEXT_PUBLIC_SUPERIOR_MODE = 'true'
    const s = defaultParityState()
    assert.equal(s.uiParityMode, false, 'env can flip parity off')
    assert.equal(s.superiorMode, true, 'env can arm the master switch')
    // unknown strings fall back to the safe default, not a random parse
    process.env.NEXT_PUBLIC_UI_PARITY_MODE = 'banana'
    assert.equal(defaultParityState().uiParityMode, true, 'unparseable env falls back to parity')
  } finally {
    if (typeof origParity === 'undefined') delete process.env.NEXT_PUBLIC_UI_PARITY_MODE
    else process.env.NEXT_PUBLIC_UI_PARITY_MODE = origParity
    if (typeof origSuperior === 'undefined') delete process.env.NEXT_PUBLIC_SUPERIOR_MODE
    else process.env.NEXT_PUBLIC_SUPERIOR_MODE = origSuperior
  }
})

test('filterSuperior: un-gated cards always show, gated cards follow their flag', () => {
  const items = [
    { id: 'plain' },
    { id: 'gated', superior: 'tokenEconomy' as const },
    { id: 'gated2', superior: 'wingmanAi' as const },
  ]
  const showOf = (s: ParityState) => (f: Parameters<typeof isSuperiorVisible>[0]) => isSuperiorVisible(f, s)
  const featureOf = (i: (typeof items)[number]) => i.superior

  // standard posture: only the un-gated card survives
  assert.deepEqual(
    filterSuperior(items, showOf(defaultParityState()), featureOf).map((i) => i.id),
    ['plain'],
  )
  // superior mode: everything shows
  const superior = { ...defaultParityState(), superiorMode: true }
  assert.deepEqual(filterSuperior(items, showOf(superior), featureOf).map((i) => i.id), [
    'plain',
    'gated',
    'gated2',
  ])
  // per-feature override surfaces exactly that one gated card
  const override: ParityState = { ...defaultParityState(), superiorOverrides: { wingmanAi: true } }
  assert.deepEqual(filterSuperior(items, showOf(override), featureOf).map((i) => i.id), ['plain', 'gated2'])
})

test('filterSuperior: works with href-map accessors (the Spaces shape)', () => {
  const spaces = [{ href: '/pulse' }, { href: '/premium' }]
  const map: Record<string, (typeof SUPERIOR_FEATURES)[number]> = { '/pulse': 'localPulse' }
  const show = (f: Parameters<typeof isSuperiorVisible>[0]) => isSuperiorVisible(f, defaultParityState())
  assert.deepEqual(
    filterSuperior(spaces, show, (s) => map[s.href]).map((s) => s.href),
    ['/premium'],
    'mapped surface hidden in standard mode; unmapped surface visible',
  )
})
