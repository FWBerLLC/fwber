#!/usr/bin/env node
/**
 * muse-dispatch.mjs — Phase 4 of the dual-agent audit: drive the Muse.ai chat tab via Edge CDP.
 *
 * find   : inspect the Muse tab's DOM (composer candidates + thread context) without typing
 * send   : focus the composer, insert the prompt as real input events, press Enter to send
 *
 * The script NEVER closes or navigates user tabs; it only types into the chat composer of the
 * already-open Muse tab. Usage:
 *   node tools/muse-dispatch.mjs find
 *   node tools/muse-dispatch.mjs send --prompt-file tools/muse-qa-prompt.txt
 */

import { readFileSync } from 'node:fs'

const CDP = 'http://127.0.0.1:9222'
const args = process.argv.slice(2)
const mode = args[0] ?? 'find'
const promptFile = args.includes('--prompt-file') ? args[args.indexOf('--prompt-file') + 1] : null

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    let seq = 0
    const pending = new Map()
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
        close: () => ws.close(),
      })
    ws.onerror = (e) => reject(new Error('ws error: ' + (e.message || 'unknown')))
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && pending.has(msg.id)) {
        const { res, rej, method } = pending.get(msg.id)
        pending.delete(msg.id)
        msg.error ? rej(new Error(`${method}: ${msg.error.message}`)) : res(msg.result)
      }
    }
  })
}

// find the Muse tab (title/url heuristics — leave every other tab alone).
// --url-match <substr> pins the exact thread so a dispatch can never hit an unrelated
// conversation (e.g. another project's active audit thread).
const urlMatch = args.includes('--url-match') ? args[args.indexOf('--url-match') + 1] : null
const list = await (await fetch(`${CDP}/json/list`)).json()
const tab = list.find((t) => {
  if (t.type !== 'page' || !/muse\.ai/i.test(t.url ?? '')) return false
  if (urlMatch) return (t.url ?? '').includes(urlMatch)
  return /muse/i.test(t.title ?? '')
})
if (!tab) {
  console.error('NO_MUSE_TAB: open https://muse.ai in Edge and retry')
  process.exit(2)
}
console.log(`Muse tab: "${tab.title}" ${tab.url}`)

const conn = await connect(tab.webSocketDebuggerUrl)
try {
  const evalJs = async (expression) =>
    (await conn.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }))
      .result?.value

  if (mode === 'find') {
    const info = await evalJs(`(() => {
      const pick = (el) => ({
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute('type'),
        placeholder: el.getAttribute('placeholder'),
        aria: el.getAttribute('aria-label'),
        role: el.getAttribute('role'),
        contentEditable: el.getAttribute('contenteditable'),
        name: el.getAttribute('name'),
        cls: (el.className || '').toString().slice(0, 60),
      })
      const fields = [...document.querySelectorAll('textarea, input[type="text"], [contenteditable="true"]')].map(pick)
      const buttons = [...document.querySelectorAll('button')].slice(0, 25).map(b => (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 40))
      return {
        title: document.title,
        url: location.href,
        bodyTextHead: (document.body.innerText || '').slice(0, 400),
        fields, buttons,
      }
    })()`)
    console.log(JSON.stringify(info, null, 2))
  } else if (mode === 'send') {
    if (!promptFile) throw new Error('--prompt-file required for send mode')
    const prompt = readFileSync(promptFile, 'utf-8')
    // locate composer (textarea first, then contenteditable), focus it, type, press Enter
    const focused = await evalJs(`(() => {
      const el = document.querySelector('textarea') || document.querySelector('[contenteditable="true"]') || document.querySelector('input[type="text"]')
      if (!el) return false
      el.focus()
      el.click()
      window.__museComposer = el
      return true
    })()`)
    if (!focused) throw new Error('composer not found — run find mode to inspect the DOM')
    await conn.send('Input.insertText', { text: prompt })
    await sleep(300)
    await conn.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await conn.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    console.log('PROMPT_SENT: ' + prompt.slice(0, 120) + '...')
  }
} finally {
  conn.close()
}