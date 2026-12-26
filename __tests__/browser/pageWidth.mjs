/**
 * Does every page, and all that its tabs open, fit a screen of 320 px? That is the width at
 * which a page must not need sideways scrolling (WCAG 2.2, 1.4.10 Reflow).
 *
 *   npm run build && npm run test:width
 *
 * It starts the built app with invented vendors (`inventedVendors.mjs`) and opens it in Chrome
 * (or CHROME_PATH), without the network. Each view must show its invented figures.
 *
 * It does not see: text that is cut off inside a box; Safari and Firefox; the sections of the
 * Quant Lab after the first, which are plain buttons; other timeframes and expiries.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inventedStreams } from './inventedVendors.mjs'
import { kindsOf, missingKinds, pagesFrom, verdict } from './pageWidthRules.mjs'

const WIDTH = 320
/** Rows grow when figures arrive: a view is watched until it has all of them and has been quiet for a while. */
const QUIET_MS = 1_000
const LONGEST_MS = 15_000
const PAGE_LIMIT_MS = 30_000

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** Runs in the page. `inTab`: read the text of the open tab only, not of the page around it. */
function look(inTab) {
  const root = document.documentElement
  const isCut = (e) => { for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return true; return false }
  const wide = root.scrollWidth <= root.clientWidth ? [] : [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > root.clientWidth + 0.5 && !isCut(e))
  const panel = inTab && [...document.querySelectorAll('[role=tabpanel]')].find((e) => e.offsetWidth > 0)
  return {
    over: root.scrollWidth - root.clientWidth,
    text: (panel || document.body).innerText,
    isLoading: [...document.querySelectorAll('.animate-pulse, .animate-spin')].some((e) => e.getBoundingClientRect().width > 30), // A dot that says "live" is smaller.
    parts: wide.filter((e) => !wide.some((x) => x !== e && e.contains(x))).slice(0, 3)
      .map((e) => `ends at ${Math.round(e.getBoundingClientRect().right)} px: <${e.tagName.toLowerCase()} class="${e.getAttribute('class') ?? ''}">`),
  }
}

async function startApp() {
  const port = await new Promise((done, fail) => {
    const probe = createServer().on('error', fail).listen(0, () => { const { port } = probe.address(); probe.close(() => done(port)) })
  })
  const app = spawn(process.execPath, ['--import', new URL('./inventedVendors.mjs', import.meta.url).href, 'node_modules/next/dist/bin/next', 'start', '-p', String(port)], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, NODE_ENV: 'production' } })
  const unanswered = new Set()
  let said = ''
  app.stderr.on('data', (d) => {
    said = (said + d).slice(-20_000)
    for (const [, address] of said.matchAll(/^NO INVENTED ANSWER for (\S+)\n/gm)) unanswered.add(address)
  })
  const base = `http://localhost:${port}`
  for (let i = 0; !(await fetch(base).then((r) => r.ok, () => false)); i++) {
    if (i > 60 || app.exitCode !== null) { app.kill(); throw new Error(`The app did not start. Was it built?\n${said}`) }
    await sleep(500)
  }
  return { base, unanswered, stop: () => app.kill() }
}

/** Chrome's own protocol, so that no package is needed. */
async function openChrome() {
  const path = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p))
  if (!path) throw new Error('No Chrome found: set CHROME_PATH')
  const folder = mkdtempSync(join(tmpdir(), 'page-width-'))
  const chrome = spawn(path, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${folder}`, '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost', ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const address = await new Promise((done, fail) => {
    let said = ''
    chrome.stderr.on('data', (d) => { said += d; const m = said.match(/DevTools listening on (\S+)/); if (m) done(m[1]) })
    chrome.on('error', fail)
    chrome.on('exit', () => fail(new Error(`Chrome did not start: ${said.slice(0, 500)}`)))
  })
  const socket = new WebSocket(address)
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = () => fail(new Error('No connection to Chrome')) })
  const waiting = new Map()
  let last = 0
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data)
    if (!waiting.has(id)) return
    const { done, fail } = waiting.get(id)
    waiting.delete(id)
    if (error) fail(new Error(error.message))
    else done(result)
  }
  socket.onclose = () => { for (const { fail } of waiting.values()) fail(new Error('Chrome closed')) }
  const send = (method, params = {}, sessionId) => new Promise((done, fail) => {
    if (socket.readyState !== WebSocket.OPEN) return fail(new Error('Chrome closed'))
    waiting.set(++last, { done, fail })
    socket.send(JSON.stringify({ id: last, method, params, sessionId }))
  })
  const close = async () => {
    const gone = new Promise((done) => chrome.once('exit', done))
    if (chrome.exitCode === null && chrome.kill()) await gone
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  }
  return { send, close }
}

/** The page and each of its tabs. `n` makes every page a visitor of its own for the rate limit. */
async function viewsOf(send, base, { page, address }, n) {
  const { browserContextId } = await send('Target.createBrowserContext')
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const run = async (code) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true }, sessionId)
    if (exceptionDetails) throw new Error(`${address}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
    return result.value
  }
  /** The widest state while the figures arrive, with the text of the last. */
  const watch = async (tab) => {
    const kinds = kindsOf(page, tab)
    const start = Date.now()
    let widest = { over: 0, parts: [] }
    let now = { text: '' }
    let changed = start
    while (Date.now() < start + LONGEST_MS && (missingKinds(kinds, now.text).length || Date.now() < changed + QUIET_MS)) {
      await sleep(200)
      const { length } = now.text
      now = await run(`(${look})(${Boolean(tab)})`)
      if (now.isLoading || Math.abs(now.text.length - length) > 40) changed = Date.now() // A new price changes fewer letters.
      if (now.over > widest.over) widest = now
    }
    return { page, address, tab, status: 200, over: widest.over, parts: widest.parts, text: now.text }
  }
  try {
    await send('Network.setExtraHTTPHeaders', { headers: { 'x-real-ip': `10.0.0.${n}` } }, sessionId)
    await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: 800, deviceScaleFactor: 2, mobile: true }, sessionId)
    await send('Page.enable', {}, sessionId)
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${inventedStreams})()` }, sessionId)
    const { errorText } = await send('Page.navigate', { url: base + address }, sessionId)
    if (errorText) return [{ page, address, status: errorText }]
    const start = Date.now()
    while (await run('document.readyState') !== 'complete') {
      if (Date.now() > start + PAGE_LIMIT_MS) return [{ page, address, status: `not ready after ${PAGE_LIMIT_MS / 1000} s` }]
      await sleep(100)
    }
    const status = await run('performance.getEntriesByType("navigation")[0].responseStatus')
    if (status !== 200) return [{ page, address, status }]
    const views = [await watch()]
    const count = await run('document.querySelectorAll("[role=tab]").length')
    for (let i = 0; i < count; i++) {
      const tab = await run(`(() => { const t = document.querySelectorAll('[role=tab]')[${i}]; t.click(); return t.innerText.trim() })()`)
      views.push(await watch(tab))
    }
    return views
  } finally {
    await send('Target.disposeBrowserContext', { browserContextId })
  }
}

let app
let browser
try {
  app = await startApp()
  browser = await openChrome()
  const pages = pagesFrom(readdirSync('app', { recursive: true }))
  const views = []
  let n = 0
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let page; (page = pages.shift());) views.push(...await viewsOf(browser.send, app.base, page, ++n))
  }))
  const { lines, isOk } = verdict(views, [...app.unanswered])
  console.log(lines.join('\n'))
  process.exitCode = isOk ? 0 : 1
} finally {
  await browser?.close()
  app?.stop()
}
