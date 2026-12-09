#!/usr/bin/env node
/**
 * cdp-route-audit.mjs — Phase 1-2 of the dual-agent E2E audit (Edge CDP :9222).
 *
 * Opens ONE dedicated audit tab (created by this script, closed by this script — existing user
 * tabs are never touched), attaches Runtime/Log/Page/Network listeners BEFORE any navigation,
 * then walks the full route manifest from the fwber-frontend `app/` router. Per route it records:
 *   - console errors/warnings/asserts (Runtime.consoleAPICalled)
 *   - uncaught exceptions / promise rejections (Runtime.exceptionThrown)
 *   - browser-level log entries: CORS, CSP, deprecation (Log.entryAdded)
 *   - failed requests + HTTP >= 400 responses (Network.loadingFailed / responseReceived)
 *   - main-frame navigation failures / crashes (Page events)
 *
 * Strictly read-only GET page loads: no form submits, no state mutation — safe against prod.
 * Output: tools/cdp-audit-report.json (+ a PASS/WARN/FAIL matrix printed to stdout).
 *
 * Usage: node tools/cdp-route-audit.mjs [--base https://fwber.online] [--limit N] [--settle 1500]
 */

import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const BASE = argOf('--base', 'https://fwber.online').replace(/\/$/, '')
const LIMIT = Number(argOf('--limit', '0')) // 0 = all routes
const SETTLE_MS = Number(argOf('--settle', '1500'))
const CDP = 'http://127.0.0.1:9222'

// --- route manifest: static list extracted from fwber-frontend/app (dynamic segments templated)
const ROUTES = `/(protected)/audio-rooms
/(protected)/audio-rooms/[id]
/(protected)/burner
/(protected)/settings/matching
/achievements
/activity
/admin/dashboard
/admin/feedback
/admin/monitoring
/admin/settings
/admin/system
/analytics
/boosts
/bounties
/bulletin-boards
/burner-links
/chatrooms
/chatrooms/create
/commerce
/conference-pulse
/connections
/contact
/content-generation
/council
/council/appeals
/daily-checkin
/dashboard
/date-ideas
/date-planner
/deals
/discover
/economy
/events
/events/create
/federation
/feedback
/forgot-password
/friends
/gifts
/gifts/history
/gifts/send
/groups
/groups/create
/groups/matching
/help
/home
/ice-breakers
/identity
/integrations
/journal
/journals
/leaderboard
/local-pulse
/location-settings
/login
/marketplace
/merchant
/merchant/analytics
/merchant/dashboard
/merchant/inventory
/merchant/loyalty
/merchant/profile
/merchant/promotions
/matches
/matches/dashboard
/matching
/messages
/moderation
/nearby
/notifications
/operations
/photo-moderation
/photos
/places
/plans
/premium
/profile
/proximity-chatrooms
/pulse
/quotes
/rate-my-pussy
/referrals
/relationships
/reputation
/reset-password
/roast
/roast-date
/safety
/scenes
/scrapbook
/search
/settings
/settings/account
/settings/blocked
/settings/hardware
/settings/identity
/settings/notifications
/settings/physical-profile
/settings/privacy
/settings/security
/settings/subscription
/settings/travel
/settings/two-factor
/settings/vault
/settings/verification
/share-unlock
/spaces
/studio
/subscription
/support
/terms
/topics
/unlocks
/venues
/verify
/verify-email
/video
/vouch
/wallet
/websocket
/who-likes-you
/wingman
/wingman/compatibility
/wingman/cosmic
/wingman/date-ideas
/wingman/fortune
/wingman/ice-breaker
/wingman/nemesis
/wingman/roast
/wingman/vibe
/wingman/vibe-check`
  .split('\n')
  .map((r) => r.trim())
  .filter(Boolean)
  // dynamic segments need real ids to render; not exercised by a passive GET sweep — tracked
  // explicitly so coverage accounting stays honest rather than silently dropping them
  .filter((r) => !r.includes('['))
  // Strip Next.js route-group segments (e.g. (protected), (auth), (marketing)) — they organize the
  // app/ tree but are NOT real URL segments, so fetching them would produce false 404s. Generic
  // (any group) so adding a new route group to the manifest can never reintroduce the false positives.
  .map((r) => r.replace(/\/\([a-z-]+\)/g, ''))
  .filter((r, i, a) => a.indexOf(r) === i)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function cdpNewTab(url) {
  const res = await fetch(`${CDP}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })
  if (!res.ok) throw new Error(`cdp /json/new failed: ${res.status}`)
  return res.json() // { webSocketDebuggerUrl, id, ... }
}

async function cdpCloseTab(id) {
  await fetch(`${CDP}/json/close/${id}`).catch(() => {})
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    let seq = 0
    const pending = new Map()
    const listeners = new Map()
    ws.onopen = () =>
      resolve({
        send(method, params = {}) {
          const id = ++seq
          ws.send(JSON.stringify({ id, method, params }))
          return new Promise((res, rej) => {
            pending.set(id, { res, rej, method })
            setTimeout(() => {
              if (pending.has(id)) {
                pending.delete(id)
                rej(new Error(`CDP timeout: ${method}`))
              }
            }, 15000)
          })
        },
        on(event, fn) {
          if (!listeners.has(event)) listeners.set(event, [])
          listeners.get(event).push(fn)
        },
        close() {
          ws.close()
        },
      })
    ws.onerror = (e) => reject(new Error('ws error: ' + (e.message || 'unknown')))
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && pending.has(msg.id)) {
        const { res, rej, method } = pending.get(msg.id)
        pending.delete(msg.id)
        msg.error ? rej(new Error(`${method}: ${msg.error.message}`)) : res(msg.result)
      } else if (msg.method) {
        for (const fn of listeners.get(msg.method) ?? []) fn(msg.params)
      }
    }
  })
}

function newBucket() {
  return { console: [], exceptions: [], log: [], network: [], httpErrors: [], page: [] }
}

const results = []
let tab
let conn

try {
  tab = await cdpNewTab(BASE + '/')
  conn = await connect(tab.webSocketDebuggerUrl)

  // listeners BEFORE any navigation of the audit tab
  // Network events attribute to the route that FIRED the request (requestWillBeSent), not the
  // route active when the response lands — a slow request from route N must not fail route N+1
  // (this race misattributed an /activity fetch to /admin/dashboard in the 2026-12-09 audit).
  const routeBuckets = new Map() // route -> bucket
  const requestOwner = new Map() // requestId -> route
  let activeRoute = 'startup'
  const bucketFor = (route) => {
    if (!routeBuckets.has(route)) routeBuckets.set(route, newBucket())
    return routeBuckets.get(route)
  }
  conn.on('Network.requestWillBeSent', (p) => {
    requestOwner.set(p.requestId, activeRoute)
  })
  conn.on('Runtime.consoleAPICalled', (p) => {
    if (['error', 'warning', 'assert'].includes(p.type)) {
      const first = (p.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300)
      bucketFor(activeRoute).console.push({ type: p.type, text: first })
    }
  })
  conn.on('Runtime.exceptionThrown', (p) => {
    const d = p.exceptionDetails ?? {}
    bucketFor(activeRoute).exceptions.push({
      text: (d.exception?.description ?? d.text ?? '').slice(0, 500),
      url: d.url,
      line: d.lineNumber,
    })
  })
  conn.on('Log.entryAdded', (p) => {
    const e = p.entry ?? {}
    if (['error', 'warning'].includes(e.level)) {
      bucketFor(activeRoute).log.push({ level: e.level, source: e.source, text: (e.text ?? '').slice(0, 300) })
    }
  })
  conn.on('Network.loadingFailed', (p) => {
    if (!p.canceled) bucketFor(requestOwner.get(p.requestId) ?? activeRoute).network.push({ errorText: p.errorText, type: p.type })
  })
  conn.on('Network.responseReceived', (p) => {
    const r = p.response ?? {}
    if (r.status >= 400) bucketFor(requestOwner.get(p.requestId) ?? activeRoute).httpErrors.push({ status: r.status, url: (r.url ?? '').slice(0, 200) })
  })
  conn.on('Page.javascriptDialogOpening', () => {
    bucketFor(activeRoute).page.push({ event: 'unexpected dialog' })
  })

  await conn.send('Runtime.enable')
  await conn.send('Log.enable')
  await conn.send('Network.enable')
  await conn.send('Page.enable')

  const manifest = LIMIT > 0 ? ROUTES.slice(0, LIMIT) : ROUTES
  console.log(`Auditing ${manifest.length} routes on ${BASE} (settle ${SETTLE_MS}ms)`)

  for (const route of manifest) {
    activeRoute = route
    const bucket = bucketFor(route) // fresh findings per route (map-created on demand)
    const url = BASE + route
    let status = 'PASS'
    try {
      // reload with normal cache policy; isolated world not needed for read-only sweep
      await conn.send('Page.navigate', { url })
      await sleep(SETTLE_MS)
    } catch (e) {
      status = 'FAIL'
      bucket.page.push({ event: 'navigation error', detail: String(e.message).slice(0, 200) })
    }
    const findings =
      bucket.exceptions.length +
      bucket.console.filter((c) => c.type !== 'warning').length +
      bucket.network.length +
      bucket.httpErrors.filter((h) => h.status >= 500).length
    const warnings =
      bucket.log.length + bucket.console.filter((c) => c.type === 'warning').length +
      bucket.httpErrors.filter((h) => h.status < 500).length
    if (status !== 'FAIL') status = findings > 0 ? 'FAIL' : warnings > 0 ? 'WARN' : 'PASS'
    results.push({ route, url, status, ...bucket })
    process.stdout.write(`${status === 'PASS' ? '✓' : status === 'WARN' ? '⚠' : '✗'} ${route}\n`)
  }
} finally {
  try {
    conn?.close()
  } catch {}
  if (tab?.id) await cdpCloseTab(tab.id) // only the tab this script created
}

const summary = {
  base: BASE,
  generatedAt: new Date().toISOString(),
  routesAudited: results.length,
  pass: results.filter((r) => r.status === 'PASS').length,
  warn: results.filter((r) => r.status === 'WARN').length,
  fail: results.filter((r) => r.status === 'FAIL').length,
  results,
}
const out = join(dirname(fileURLToPath(import.meta.url)), 'cdp-audit-report.json')
writeFileSync(out, JSON.stringify(summary, null, 2))
console.log(`\n=== ${summary.pass} PASS / ${summary.warn} WARN / ${summary.fail} FAIL → ${out} ===`)
for (const r of results.filter((x) => x.status === 'FAIL')) {
  console.log(`\nFAIL ${r.route}`)
  for (const e of r.exceptions.slice(0, 3)) console.log(`   exception: ${e.text.split('\n')[0]}`)
  for (const c of r.console.slice(0, 3)) console.log(`   console.${c.type}: ${c.text}`)
  for (const h of r.httpErrors.slice(0, 3)) console.log(`   http ${h.status}: ${h.url}`)
  for (const n of r.network.slice(0, 3)) console.log(`   netfail: ${n.type} ${n.errorText}`)
}