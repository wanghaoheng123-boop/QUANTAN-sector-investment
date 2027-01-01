/** The decisions of `pageWidth.mjs`, without a browser. */
import { FIGURES } from './inventedVendors.mjs'

/** One example for each variable part of an address. Technology has the longest row of
 * holdings; the ticker is long and has no hyphen, where a line could break. */
const EXAMPLES = { '[slug]': 'technology', '[sector]': 'technology', '[ticker]': 'HINDUNILVR.NS' }

/**
 * What must be on a view before its width counts: '' as the page opens, then behind each of its
 * tabs, and behind each tab in a tab. A kind of invented figure, or words that the page itself writes.
 */
const BITCOIN = {
  '': ['coin', 'bars'],
  Chart: ['bars'],
  'Quant Lab': ['funding', 'openInterest', 'longShort'],
  'Quant Lab > Funding & OI': ['funding', 'openInterest', 'longShort'],
  'Quant Lab > Liquidations': ['liquidations'],
  'Quant Lab > Analysis': ['bars'],
}
export const SHOWS = {
  '': { '': ['quote', 'news'] },
  briefs: { '': ['quote'] },
  'briefs/sector/[sector]': { '': ['quote', 'news'] },
  commodities: { '': ['quote'] },
  crypto: BITCOIN,
  'crypto/btc': BITCOIN,
  desk: { '': ['quote'] },
  heatmap: { '': ['quote'] },
  'ma-deviation': { '': ['bars'] },
  'sector/[slug]': { '': ['quote', 'bars'], Chart: ['bars'], News: ['news'], 'Short Interest': ['shortInterest'] },
  'stock/[ticker]': {
    '': ['quote', 'bars'],
    Chart: ['bars'],
    'Quant Lab': ['company'],
    'Quant Lab > Summary': ['company'],
    'Quant Lab > Technicals & RS': ['bars'],
    'Quant Lab > Financials': ['statements'],
    'Quant Lab > Valuation': ['Bear (higher discount rate'],
    'Quant Lab > LLM Agents': ['Paste your API key below'],
    'Quant Lab > Investing frameworks': ['Seven framework themes'],
    Options: ['options'],
    'Short Interest': ['shortInterest'],
    News: ['news'],
  },
  'auth/signin': { '': ['By signing in you agree'] },
  backtest: { '': ['EXCESS VS B&H'], Overview: ['tickers'], Signals: ['AAPL'], Instruments: ['AAPL'], Trades: ['Winning Trades'], Analysis: ['AAPL'] },
  portfolio: { '': ['No claim of skill is supported'] },
  'portfolio/factor-attribution': { '': ['The calculation itself is not built yet'] },
  'risk/scenarios': { '': ['Hypothetical: equity'] },
}

/** undefined: nobody has written it down. */
export const kindsOf = (page, tab = '') => SHOWS[page]?.[tab]
const marksOf = (kind) => FIGURES[kind] ?? [kind]

/** All pages, from the files in `app`: a new page is opened without being added to a list. */
export function pagesFrom(files) {
  return files
    .map((f) => f.replaceAll('\\', '/'))
    .filter((f) => /(^|\/)page\.[jt]sx?$/.test(f))
    .map((f) => {
      const parts = f.split('/').slice(0, -1)
      const missing = parts.find((part) => part.startsWith('[') && !EXAMPLES[part])
      if (missing) throw new Error(`app/${f}: add an example for ${missing} to EXAMPLES in __tests__/browser/pageWidthRules.mjs`)
      return { page: parts.filter((part) => !/^\(.*\)$/.test(part)).join('/') }
    })
    .map(({ page }) => ({ page, address: `/${page.replace(/\[[^\]]+\]/g, (part) => EXAMPLES[part])}` }))
    .sort((a, b) => a.address.localeCompare(b.address))
}

/** The kinds that are not on it yet. A page writes figures with commas, and spaces of any kind. */
export function missingKinds(kinds, text) {
  const plain = text.replaceAll(',', '').replace(/\s+/g, ' ')
  return (kinds ?? []).filter((kind) => !marksOf(kind).some((mark) => plain.includes(mark)))
}

function problemOf({ page, tab, status, over, parts, cut, barriers, text, isDone }) {
  if (status !== 200) return `status ${status}`
  const kinds = kindsOf(page, tab)
  if (!kinds) return 'write down in SHOWS (__tests__/browser/pageWidthRules.mjs) what it shows'
  if (over > 0) return `${over} px too wide\n       ${parts.join('\n       ')}`
  if (cut.length) return `its text is cut off or torn apart\n       ${cut.slice(0, 3).join('\n       ')}`
  if (barriers.length) return `not everybody can use it (axe)\n       ${barriers.join('\n       ')}`
  // Without its figures a page is short, so it would fit for the wrong reason.
  const [missing] = missingKinds(kinds, text)
  if (missing) return `its width says nothing: ${missing}${FIGURES[missing] ? ` (${FIGURES[missing].join(' or ')})` : ''} is not on it`
  return !isDone && 'its width says nothing: it was still loading when the time was up'
}

/**
 * `views`: { page (folder in `app`), address, tab?, status, over (px), parts (what sticks out), cut (text that a box cuts off, or a sign apart from its number), barriers (what axe reports), text, isDone }
 * `unanswered`: addresses the app or a page asked for and `inventedVendors.mjs` does not know
 */
export function verdict(views, unanswered) {
  const lost = views.filter((v) => !v.tab && v.status === 200).flatMap(({ page, address }) =>
    Object.keys(SHOWS[page] ?? {}).filter((tab) => tab && !views.some((v) => v.page === page && v.tab === tab))
      .map((tab) => ({ name: `${address} [${tab}]`, problem: 'this tab is written down in SHOWS and is not on the page' })))
  const rows = views
    .map((v) => ({ name: v.address + (v.tab ? ` [${v.tab}]` : ''), problem: problemOf(v) }))
    .concat(lost)
    .sort((a, b) => a.name.localeCompare(b.name))
  const failed = rows.filter((r) => r.problem).length
  const lines = [
    ...rows.map((r) => (r.problem ? `FAIL ${r.name}: ${r.problem}` : `ok   ${r.name}`)),
    ...unanswered.map((u) => `FAIL no invented answer for ${u} (add one to __tests__/browser/inventedVendors.mjs)`),
    `${rows.length} views, ${failed} failed`,
  ]
  return { lines, isOk: rows.length > 0 && !failed && !unanswered.length }
}
