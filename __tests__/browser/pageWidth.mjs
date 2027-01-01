/**
 * Does every page, and all that its tabs open, fit a screen of 320 px? That is the width at
 * which a page must not need sideways scrolling (WCAG 2.2, 1.4.10 Reflow). And does no box cut
 * off the text in it, where nobody can scroll to the rest? Does axe find a barrier: text without
 * contrast, a control without a name, too small, or out of reach of the keyboard?
 *
 *   npm run build && npm run test:width
 *
 * It starts the built app with invented vendors (`inventedVendors.mjs`) and opens it in Chrome
 * (or CHROME_PATH), without the network. Each view must show its invented figures.
 *
 * It does not see: text that is cut off at the top or bottom, by "clip-path", or by the edge of
 * the screen where that does not make the page wider; what a field holds, and a canvas; what a
 * press opens, except a tab; what comes later without a request; Safari and Firefox; other
 * timeframes and expiries; the contrast of text on a gradient, which axe cannot judge: their number
 * is printed at the end.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SAMPLE, cutOff } from './cutOff.mjs'
import { inventedStreams } from './inventedVendors.mjs'
import { kindsOf, missingKinds, pagesFrom, verdict } from './pageWidthRules.mjs'

const WIDTH = 320
/**
 * The site's font comes from the network, and what Chrome takes without it differs from computer
 * to computer. So a font that comes with Next stands in, made 8% larger: in samples of
 * words, capitals and figures nothing was narrower than in Inter, and bold words were 9% wider.
 */
const FONT = readFileSync('node_modules/next/dist/next-devtools/server/font/geist-latin.woff2', 'base64')
const useFont = (font) => document.fonts.add(new FontFace('Inter', Uint8Array.from(atob(font), (c) => c.charCodeAt(0)), { weight: '100 900', sizeAdjust: '108%' }))
/** Rows grow when figures arrive: a view is watched until it has all of them and has been quiet for a while. */
const QUIET_MS = 1_000
const LONGEST_MS = 15_000
const PAGE_LIMIT_MS = 30_000
/** A page that is frozen, or asks a question, would hold up the run for ever. */
const CHROME_LIMIT_MS = 20_000
/** WCAG 2.2, levels A and AA, and what axe calls best practice. It says nothing about most of WCAG: no program can. */
const AXE = readFileSync('node_modules/axe-core/axe.min.js', 'utf8')
const AXE_RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']

const SITE_FONTS = 'https://fonts.googleapis.com/'

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const within = (ms, what, promise) => {
  let timer
  return Promise.race([promise, new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(`${what} within ${ms / 1000} s`)), ms) })]).finally(() => clearTimeout(timer))
}

/** What has been started, so that it also ends after an error or Ctrl-C. SIGKILL at the latest, because something frozen does not listen to less. */
const started = []
let stopping
const stopAll = () => (stopping ??= Promise.allSettled(started.map((stop) => stop())))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stopAll().finally(() => process.exit(1)))

/** Runs in the page. `inTab`: read the text of the open tab only, not of the page around it. */
function look(inTab) {
  const root = document.documentElement
  const isCut = (e) => { for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return true; return false }
  // Text can stick out of a box that itself fits.
  const textEnd = (e) => Math.max(0, ...[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => { const r = document.createRange(); r.selectNode(n); return r.getBoundingClientRect().right }))
  const end = (e) => Math.round(Math.max(e.getBoundingClientRect().right, getComputedStyle(e).overflowX === 'visible' ? textEnd(e) : 0))
  const wide = root.scrollWidth <= root.clientWidth ? [] : [...document.querySelectorAll('body *')].filter((e) => end(e) > root.clientWidth && !isCut(e))
  const panel = inTab && [...document.querySelectorAll('[role=tabpanel]')].filter((e) => e.offsetWidth > 0).at(-1) // The inner one.
  return {
    over: root.scrollWidth - root.clientWidth,
    text: (panel || document.body).innerText,
    isLoading: [...document.querySelectorAll('.animate-pulse, .animate-spin')].some((e) => e.getBoundingClientRect().width > 12), // A dot that says "live" is smaller.
    parts: wide.filter((e) => !wide.some((x) => x !== e && e.contains(x))).slice(0, 3)
      .map((e) => `ends at ${end(e)} px: "${(e.textContent ?? '').trim().slice(0, 40)}" in <${e.tagName.toLowerCase()} class="${e.getAttribute('class') ?? ''}">`),
  }
}

/**
 * Runs in the page, where axe is loaded: one line for each kind of barrier, and how many texts axe could not judge.
 * It judges no text that has scrolled beyond the box that gives it its ground, so the colours are judged once more with all boxes open.
 */
async function barriersOf(rules) {
  const run = (runOnly) => window.axe.run(document, { runOnly, resultTypes: ['violations', 'incomplete'] })
  const first = await run(rules)
  const opened = document.head.appendChild(document.createElement('style'))
  opened.textContent = '* { overflow: visible !important }'
  const second = await run(['color-contrast'])
  opened.remove()
  const open = [...first.incomplete, ...second.incomplete]
  const line = ({ id, nodes }) => `${id} x${nodes.length}: ${nodes[0].failureSummary.split('\n')[1].trim().slice(0, 160)}\n         ${nodes[0].html.replace(/\s+/g, ' ').slice(0, 160)}`
  return {
    barriers: [...new Set([...first.violations, ...second.violations, ...open.filter(({ error }) => error)].map(line))],
    undecided: second.incomplete.reduce((sum, { nodes }) => sum + nodes.length, 0),
  }
}

async function startApp() {
  const port = await new Promise((done, fail) => {
    const probe = createServer().on('error', fail).listen(0, () => { const { port } = probe.address(); probe.close(() => done(port)) })
  })
  const app = spawn(process.execPath, ['--import', new URL('./inventedVendors.mjs', import.meta.url).href, 'node_modules/next/dist/bin/next', 'start', '-p', String(port)], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, NODE_ENV: 'production', QUANTAN_SHADOW_LOG: '0' } })
  started.push(async () => app.kill('SIGKILL'))
  const unanswered = new Set()
  let said = ''
  app.stderr.on('data', (d) => {
    said = (said + d).slice(-20_000)
    for (const [, address] of said.matchAll(/^NO INVENTED ANSWER for (\S+)\n/gm)) unanswered.add(address)
  })
  const base = `http://localhost:${port}`
  for (let i = 0; !(await fetch(base, { signal: AbortSignal.timeout(5_000) }).then((r) => r.ok, () => false)); i++) {
    if (i > 60 || app.exitCode !== null) throw new Error(`The app did not start. Was it built?\n${said}`)
    await sleep(500)
  }
  return { base, unanswered }
}

/** Starts Chrome and answers with the address it listens on. */
async function startChrome() {
  const path = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => existsSync(p))
  if (!path || !existsSync(path)) throw new Error(`No Chrome found${path ? ` at ${path}` : ''}: set CHROME_PATH`)
  const folder = mkdtempSync(join(tmpdir(), 'page-width-'))
  const chrome = spawn(path, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${folder}`, '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost', ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  started.push(async () => {
    const gone = new Promise((done) => chrome.once('exit', done))
    if (chrome.exitCode === null && chrome.signalCode === null) {
      chrome.kill('SIGTERM') // Asked to end, it ends its helpers too. After SIGKILL they live on.
      await Promise.race([gone, sleep(3_000)])
      if (chrome.exitCode === null && chrome.signalCode === null && chrome.kill('SIGKILL')) await gone
    }
    chrome.stderr.destroy() // A helper that lives on holds it open, and this script would never end.
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  let said = ''
  return within(CHROME_LIMIT_MS, 'Chrome did not start', new Promise((done, fail) => {
    chrome.stderr.on('data', (d) => { said += d; const m = said.match(/DevTools listening on (\S+)/); if (m) done(m[1]) })
    chrome.on('error', fail)
    chrome.on('exit', () => fail(new Error('Chrome ended at once')))
  })).catch((error) => { throw new Error(`${error.message}. It said: ${said.slice(0, 500) || 'nothing'}`) })
}

/** Chrome's own protocol, so that no package is needed. */
async function openChrome() {
  // On GitHub it hung at the start once in 36 runs (Q-283). A Chrome that never starts fails twice.
  const address = await startChrome().catch((error) => { console.log(`${error.message}\nOne more try.`); return startChrome() })
  const socket = new WebSocket(address)
  await within(CHROME_LIMIT_MS, 'No connection to Chrome', new Promise((done, fail) => { socket.onopen = done; socket.onerror = () => fail(new Error('No connection to Chrome')) }))
  const waiting = new Map()
  /** Session to what listens to its events. */
  const listeners = new Map()
  let last = 0
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params, sessionId } = JSON.parse(data)
    if (method) listeners.get(sessionId)?.(method, params)
    if (!waiting.has(id)) return
    const { done, fail } = waiting.get(id)
    waiting.delete(id)
    if (error) fail(new Error(error.message))
    else done(result)
  }
  socket.onclose = () => { for (const { fail } of waiting.values()) fail(new Error('Chrome closed')) }
  const send = (method, params = {}, sessionId) => within(CHROME_LIMIT_MS, `no answer to ${method}`, new Promise((done, fail) => {
    if (socket.readyState !== WebSocket.OPEN) return fail(new Error('Chrome closed'))
    waiting.set(++last, { done, fail })
    socket.send(JSON.stringify({ id: last, method, params, sessionId }))
  }))
  return { send, listeners }
}

/** The page, each of its tabs, and the tabs in those. `n` makes every page a visitor of its own for the rate limit. */
async function viewsOf({ send, listeners }, { base, unanswered }, { page, address }, n) {
  let browserContextId
  let sessionId
  /** Requests that have no answer yet. The live stream never ends. */
  const open = new Set()
  const listen = (method, { requestId, request, type, url }) => {
    if (method === 'Network.webSocketCreated') unanswered.add(`${address}: ${url}`)
    else if (method === 'Network.requestWillBeSent') {
      if (type !== 'EventSource') open.add(requestId)
      if (/^http/.test(request.url) && !request.url.startsWith(base) && !request.url.startsWith(SITE_FONTS)) unanswered.add(`${address}: ${request.url.split('?')[0]}`)
    } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') open.delete(requestId)
  }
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
    let isDone = false
    while (!isDone && Date.now() < start + LONGEST_MS) {
      await sleep(200)
      const { length } = now.text
      now = await run(`(${look})(${Boolean(tab)})`)
      if (open.size || now.isLoading || Math.abs(now.text.length - length) > 40) changed = Date.now() // A new price changes fewer letters.
      if (now.over > widest.over) widest = now
      isDone = !missingKinds(kinds, now.text).length && Date.now() > changed + QUIET_MS
    }
    return { page, address, tab, status: 200, over: widest.over, parts: widest.parts, cut: await run(`(${cutOff})()`), ...await run(`(${barriersOf})(${JSON.stringify(AXE_RULES)})`), text: now.text, isDone }
  }
  try {
    browserContextId = (await send('Target.createBrowserContext')).browserContextId
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId })
    sessionId = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId
    listeners.set(sessionId, listen)
    await send('Network.enable', {}, sessionId)
    await send('Network.setExtraHTTPHeaders', { headers: { 'x-real-ip': `10.0.0.${n}` } }, sessionId)
    await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: 800, deviceScaleFactor: 2, mobile: true }, sessionId)
    await send('Page.enable', {}, sessionId)
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${inventedStreams})(); (${useFont})('${FONT}')` }, sessionId)
    const { errorText } = await send('Page.navigate', { url: base + address }, sessionId)
    if (errorText) return [{ page, address, status: errorText }]
    const start = Date.now()
    while (await run('document.readyState') !== 'complete') {
      if (Date.now() > start + PAGE_LIMIT_MS) return [{ page, address, status: `not ready after ${PAGE_LIMIT_MS / 1000} s` }]
      await sleep(100)
    }
    const status = await run('performance.getEntriesByType("navigation")[0].responseStatus')
    if (status !== 200) return [{ page, address, status }]
    await run(`${AXE}; 0`)
    const views = [await watch()]
    const openTabs = async (tabs, before = '') => {
      const count = await run(`${tabs}.length`)
      for (let i = 0; i < count; i++) {
        const tab = before + await run(`(() => { const t = ${tabs}[${i}]; t.click(); return t.innerText.trim() })()`)
        views.push(await watch(tab))
        if (!before) await openTabs('document.querySelectorAll("[role=tabpanel] [role=tab]")', `${tab} > `)
      }
    }
    await openTabs('[...document.querySelectorAll("[role=tab]")].filter((t) => !t.closest("[role=tabpanel]"))')
    return views
  } catch (e) {
    return [{ page, address, status: e.message }]
  } finally {
    send('Target.disposeBrowserContext', { browserContextId }).catch(() => {}) // It never answers for a frozen page.
  }
}

/** Runs in an empty page: the texts of the sample that the rule is wrong about. */
async function tryCutOff(sample, rule) {
  document.body.innerHTML = sample
  await Promise.all(document.getAnimations().filter((a) => a.effect.getTiming().iterations === 1).map((a) => a.finished))
  for (const row of document.querySelectorAll('.scrolls')) row.scrollLeft = 20
  const lines = rule()
  const texts = [...document.querySelectorAll('i, input, textarea')].map((e) => e.placeholder || e.textContent)
  return texts.filter((text) => text.startsWith('cut') !== lines.some((line) => line.includes(`"${text}"`))).join(', ')
}

/** On a site without a fault, a rule that sees nothing any more would look the same. */
async function proveRules({ send }) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const run = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
    return result.value ?? result.description
  }
  const wrong = await run(`(${tryCutOff})(${JSON.stringify(SAMPLE)}, ${cutOff})`)
  if (wrong !== '') throw new Error(`The rule for text that is cut off is wrong about: ${wrong}`)
  // One barrier for each group of rules. The grey text has scrolled beyond the box that gives it its ground: only the second look sees it.
  const small = '<button style="width: 9px; height: 9px; padding: 0">x</button>'
  const page = `${small}${small}<select><option>One</option></select><button aria-label="Show">4</button><p style="line-height: 1 !important; width: 40px">Two lines of text</p><h1>One</h1><p lang="zz-nope">Text</p>
    <h3>Three</h3>
    <section style="background: #888; width: 90px"><div style="overflow: auto"><table style="width: 400px"><tr><td>One</td><td style="color: #777">Grey</td></tr></table></div></section>`
  await run(`${AXE}; 0`)
  const see = async () => String((await run(`document.body.innerHTML = ${JSON.stringify(page)}; (${barriersOf})(${JSON.stringify(AXE_RULES)})`)).barriers)
  const seen = await see()
  for (const rule of ['select-name', 'color-contrast', 'label-content-name-mismatch', 'avoid-inline-spacing', 'target-size', 'heading-order', 'valid-lang']) if (!seen.includes(rule)) throw new Error(`axe no longer sees ${rule}, only: ${seen}`)
  await run(`axe._audit.rules.find((r) => r.id === 'button-name').matches = () => { throw new Error('planted') }; 0`)
  if (!(await see()).includes('button-name')) throw new Error('A rule of axe that crashes goes unnoticed')
}

try {
  const [app, chrome] = await Promise.all([startApp(), openChrome()])
  await proveRules(chrome)
  const pages = pagesFrom(readdirSync('app', { recursive: true }))
  const views = []
  let n = 0
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let page; (page = pages.shift());) views.push(...await viewsOf(chrome, app, page, ++n))
  }))
  const { lines, isOk } = verdict(views, [...app.unanswered])
  console.log(lines.join('\n'))
  console.log(`axe could not judge the colours of ${views.reduce((sum, v) => sum + (v.undecided ?? 0), 0)} texts, most of them on a gradient`)
  process.exitCode = isOk ? 0 : 1
} finally {
  await stopAll()
}
