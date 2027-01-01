/**
 * Q-269: the parts of `npm run test:width` that need no browser. The first version of that
 * check looked at the figures of the day, so a page that was too wide passed when Yahoo was
 * down or the names were short. Hence the rules here: every view names the figures it must show.
 */
import { readdirSync } from 'node:fs'
import { expect, it, describe } from 'vitest'
import YahooFinance from 'yahoo-finance2'
import { yahooOptions } from '@/lib/data/yahooOptions'
import { FIGURES, answer } from './inventedVendors.mjs' // Replaces `fetch` in this file, too.
import { SHOWS, kindsOf, pagesFrom, verdict } from './pageWidthRules.mjs'

const files = (readdirSync('app', { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/'))
const pages: { page: string; address: string }[] = pagesFrom(files)
const view = { page: 'desk', address: '/desk', status: 200, over: 0, parts: [] as string[], cut: [] as string[], barriers: [] as string[], text: '$765,432.10', isDone: true }

describe('which pages the check opens', () => {
  it('every page of the app, with an example for each variable part', () => {
    expect(pages).toHaveLength(files.filter((f) => f.endsWith('page.tsx')).length)
    const addresses = pages.map(({ address }) => address)
    expect(addresses).toEqual(expect.arrayContaining(['/', '/briefs/sector/technology', '/sector/technology', '/stock/HINDUNILVR.NS', '/crypto/btc']))
    expect(addresses.join()).not.toMatch(/[[(]/)
  })

  it('a new page is opened without being added to a list', () => {
    expect(pagesFrom(['new/thing/page.jsx', 'new/thing/homepage.tsx', 'layout.tsx', '(group)/inner/page.tsx', 'page.tsx']))
      .toEqual([{ page: '', address: '/' }, { page: 'inner', address: '/inner' }, { page: 'new/thing', address: '/new/thing' }])
  })

  it('a variable part without an example is an error, not a page that is left out', () => {
    expect(() => pagesFrom(['fund/[isin]/page.tsx'])).toThrow('app/fund/[isin]/page.tsx: add an example for [isin]')
  })
})

describe('which figures a view must show', () => {
  it('is written down for every page, and for no page that is gone', () => {
    expect(pages.filter(({ page }) => !kindsOf(page))).toEqual([])
    expect(Object.values(SHOWS).flatMap((tabs) => Object.values(tabs)).filter((kinds) => !kinds.length)).toEqual([]) // An empty page would pass.
    expect(Object.keys(SHOWS).filter((page) => !files.includes(`${page && `${page}/`}page.tsx`))).toEqual([])
  })

  it('a tab has its own', () => {
    expect(kindsOf('stock/[ticker]')).toEqual(['quote', 'bars'])
    expect(kindsOf('stock/[ticker]', 'News')).toEqual(['news'])
    expect(kindsOf('stock/[ticker]', 'Quant Lab')).toEqual(['company'])
    expect(kindsOf('stock/[ticker]', 'Quant Lab > Financials')).toEqual(['statements'])
    expect(kindsOf('crypto/btc', 'Quant Lab')).toEqual(['funding', 'openInterest', 'longShort'])
    expect(kindsOf('backtest', 'Trades')).toEqual(['Winning Trades'])
    expect(kindsOf('stock/[ticker]', 'Dividends')).toBeUndefined()
    expect(kindsOf('new/thing')).toBeUndefined()
  })
})

describe('the verdict', () => {
  it('passes a view that fits and shows its invented figures', () => {
    expect(verdict([view, { page: 'auth/signin', address: '/auth/signin', status: 200, over: 0, parts: [], cut: [], barriers: [], text: 'By signing in you agree', isDone: true }], []))
      .toEqual({ isOk: true, lines: ['ok   /auth/signin', 'ok   /desk', '2 views, 0 failed'] })
  })

  it.each([
    ['is too wide', { over: 1, parts: ['ends at 321 px: <p class="x">'] }, 'FAIL /desk: 1 px too wide\n       ends at 321 px: <p class="x">'],
    ['cuts off text in a box', { cut: ['62 px of "Implied / sh"', '9 px', '8 px', '7 px'] }, 'FAIL /desk: its text is cut off or torn apart\n       62 px of "Implied / sh"\n       9 px\n       8 px'],
    ['keeps someone out', { barriers: ['target-size x3: 20 px', 'b', 'c', 'd'] }, 'FAIL /desk: not everybody can use it (axe)\n       target-size x3: 20 px\n       b\n       c\n       d'],
    ['shows no figures: it may be short only for that', { text: 'Prices are unavailable' }, 'FAIL /desk: its width says nothing: quote (765432.1 or 76.54%) is not on it'],
    ['has no figures and is empty', { page: 'auth/signin', text: 'Markets Portfolio' }, 'FAIL /desk: its width says nothing: By signing in you agree is not on it'],
    ['was still loading when the time was up', { isDone: false }, 'FAIL /desk: its width says nothing: it was still loading when the time was up'],
    ['has a status other than 200', { status: 500, text: undefined }, 'FAIL /desk: status 500'],
    ['did not finish', { status: 'not ready after 30 s', text: undefined }, 'FAIL /desk: status not ready after 30 s'],
    ['is a page nobody wrote figures down for', { page: 'new/thing', address: '/new/thing' }, 'FAIL /new/thing: write down in SHOWS (__tests__/browser/pageWidthRules.mjs) what it shows'],
    ['is a tab nobody wrote figures down for', { page: 'stock/[ticker]', address: '/stock/A', tab: 'Dividends' }, 'FAIL /stock/A [Dividends]: write down in SHOWS (__tests__/browser/pageWidthRules.mjs) what it shows'],
  ])('fails a view that %s', (_, change, line) => {
    const { isOk, lines } = verdict([{ ...view, address: '/a' }, { ...view, ...change }], [])
    expect([isOk, lines[1], lines[2]]).toEqual([false, line, '2 views, 1 failed'])
  })

  it('fails when a tab that is written down is not on the page', () => {
    const sector = { ...view, page: 'sector/[slug]', address: '/sector/a', text: ['quote', 'bars', 'news', 'shortInterest'].map((kind) => FIGURES[kind as keyof typeof FIGURES][0]).join(' ') }
    const views = [sector, { ...sector, tab: 'Chart' }, { ...sector, tab: 'News' }, { ...sector, tab: 'Short Interest' }]
    expect(verdict(views, []).isOk).toBe(true)
    const elsewhere = { ...views[3], page: 'stock/[ticker]', address: '/stock/a' }
    expect(verdict([...views.slice(0, 3), elsewhere], [])).toEqual({ isOk: false, lines: ['ok   /sector/a', 'ok   /sector/a [Chart]', 'ok   /sector/a [News]', 'FAIL /sector/a [Short Interest]: this tab is written down in SHOWS and is not on the page', 'ok   /stock/a [Short Interest]', '5 views, 1 failed'] })
    // A page that did not load has one line, not one for each tab.
    expect(verdict([{ ...sector, status: 500 }], []).lines).toEqual(['FAIL /sector/a: status 500', '1 views, 1 failed'])
  })

  it('needs every kind, not one of them', () => {
    const home = { ...view, page: '', address: '/' }
    expect(verdict([home], []).lines[0]).toContain('its width says nothing: news (')
    expect(verdict([{ ...home, text: `${view.text} ${FIGURES.news[0]}` }], []).isOk).toBe(true)
  })

  it('fails when the app asked a vendor that has no invented answer: a row may be missing', () => {
    expect(verdict([view], ['api.example.com/v1/rows'])).toEqual({ isOk: false, lines: ['ok   /desk', 'FAIL no invented answer for api.example.com/v1/rows (add one to __tests__/browser/inventedVendors.mjs)', '1 views, 0 failed'] })
  })

  it('fails when nothing was opened', () => {
    expect(verdict([], []).isOk).toBe(false)
  })
})

describe('the invented vendors', () => {
  const yahoo = new YahooFinance(yahooOptions)

  it('are understood by the Yahoo library with its own checks on', async () => {
    const day = 86_400_000
    const [quotes, chart, search, options, summary] = await Promise.all([
      yahoo.quote(['AAPL', '^VIX', 'BTC-USD']),
      yahoo.chart('AAPL', { period1: new Date(Date.now() - 30 * day), interval: '1d' }),
      yahoo.search('AAPL', { newsCount: 3 }),
      yahoo.options('AAPL'),
      yahoo.quoteSummary('AAPL', { modules: ['defaultKeyStatistics', 'financialData'] }),
    ])
    expect(quotes.map((q) => [q.symbol, q.regularMarketPrice])).toEqual([['AAPL', 765_432.1], ['^VIX', 765_432.1], ['BTC-USD', 765_432.1]])
    expect([chart.quotes.length, chart.quotes.at(-1)?.close]).toEqual([30, 654_321.9])
    expect(search.news.map((n) => n.publisher)).toEqual(Array(3).fill(FIGURES.news[0]))
    expect(options.options[0].calls.some((c) => c.strike === 765_000)).toBe(true)
    expect(options.expirationDates[0].getTime()).toBeGreaterThan(Date.now())
    expect(summary.defaultKeyStatistics?.sharesShort).toBe(876_543_210)
  })

  it('answer nothing for an address nobody asked before, and nothing leaves the machine', async () => {
    expect(answer(new URL('https://api.example.com/v1/rows'))).toBeUndefined()
    expect((await fetch('https://api.example.com/v1/rows')).status).toBe(503)
  })
})
