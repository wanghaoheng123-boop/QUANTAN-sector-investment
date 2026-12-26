/** The decisions of `pageWidth.mjs`, without a browser. */
import { FIGURES } from './inventedVendors.mjs'

/** One example for each variable part of an address. Technology has the longest row of holdings. */
const EXAMPLES = { '[slug]': 'technology', '[sector]': 'technology', '[ticker]': 'AAPL' }

/** What must be on a view before its width counts: invented figures, or words that come with our stored results. */
const MARKS = { ...FIGURES, backtest: ['EXCESS VS B&H'], signals: ['SECTOR REGIME MAP'] }

/** The marks a page must show, by its folder in `app`. */
export const SHOWS = {
  '': ['quote', 'news'],
  briefs: ['quote'],
  'briefs/sector/[sector]': ['quote', 'news'],
  commodities: ['quote'],
  crypto: ['coin', 'bars'],
  'crypto/btc': ['coin', 'bars'],
  desk: ['quote'],
  heatmap: ['quote'],
  'ma-deviation': ['bars'],
  'sector/[slug]': ['quote', 'bars'],
  'stock/[ticker]': ['quote', 'bars'],
  'auth/signin': [], // no figures
  backtest: ['backtest'],
  portfolio: [], // a fixed example
  'portfolio/factor-attribution': [], // no figures
  'risk/scenarios': [], // a fixed example
}

/** The same for what a tab opens. The tabs of the backtest open what the page has loaded already, except Signals. */
const TAB_SHOWS = {
  Analysis: [],
  Chart: ['bars'],
  Instruments: [],
  News: ['news'],
  Options: ['options'],
  Overview: [],
  'Quant Lab': ['company'],
  'Short Interest': ['shortInterest'],
  Signals: ['signals'],
  Trades: [],
}

/** undefined: nobody has written it down. */
export function kindsOf(page, tab) {
  if (!tab) return SHOWS[page]
  return page.startsWith('crypto') && tab === 'Quant Lab' ? ['funding', 'openInterest', 'longShort'] : TAB_SHOWS[tab]
}

/** All pages, from the files in `app`: a new page is opened without being added to a list. */
export function pagesFrom(files) {
  return files
    .map((f) => f.replaceAll('\\', '/'))
    .filter((f) => /(^|\/)page\.tsx$/.test(f))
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
  return (kinds ?? []).filter((kind) => !MARKS[kind].some((mark) => plain.includes(mark)))
}

function problemOf({ page, tab, status, over, parts, text }) {
  if (status !== 200) return `status ${status}`
  const kinds = kindsOf(page, tab)
  if (!kinds) return 'write down in SHOWS (__tests__/browser/pageWidthRules.mjs) what it shows'
  if (over > 0) return `${over} px too wide\n       ${parts.join('\n       ')}`
  const [missing] = missingKinds(kinds, text)
  // Without its figures a page is short, so it would fit for the wrong reason.
  return missing && `its width says nothing: ${missing} (${MARKS[missing].join(' or ')}) is not on it`
}

/**
 * `views`: { page (folder in `app`), address, tab?, status, over (px), parts (what sticks out), text }
 * `unanswered`: addresses the app asked for and `inventedVendors.mjs` does not know
 */
export function verdict(views, unanswered) {
  const rows = views
    .map((v) => ({ name: v.address + (v.tab ? ` [${v.tab}]` : ''), problem: problemOf(v) }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const failed = rows.filter((r) => r.problem).length
  const lines = [
    ...rows.map((r) => (r.problem ? `FAIL ${r.name}: ${r.problem}` : `ok   ${r.name}`)),
    ...unanswered.map((u) => `FAIL no invented answer for ${u} (add one to __tests__/browser/inventedVendors.mjs)`),
    `${rows.length} views, ${failed} failed`,
  ]
  return { lines, isOk: rows.length > 0 && !failed && !unanswered.length }
}
