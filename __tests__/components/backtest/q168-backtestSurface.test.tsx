// @vitest-environment jsdom
/**
 * Q-168 — the /backtest surface: one minus sign, progressive render, artifact
 * freshness, a KPI strip that compares the win rate with its base rate, and
 * keyboard-operable tabs and sort headers.
 *
 * Diagnosis: reviews/optimisation-program-2026-11-19/ (branch
 * chore/q161-optimisation-records) UX-2, UX-6, UX-7, UX-9, UX-10, QV-2, QV-4,
 * EX-1, EX-2; ledger Q161-R2, Q161-R3, Q164-R10, Q167-R10.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import BacktestPage from '@/app/backtest/page'
import SectorHeatmap from '@/components/backtest/SectorHeatmap'
import { KeyMetricsStrip } from '@/components/backtest/KeyMetricsStrip'
import { LiveSignalsPanel } from '@/components/backtest/LiveSignalsPanel'
import { getMetric } from '@/lib/metricGlossary'
import { wilsonInterval } from '@/lib/quant/winRateInterval'
import { CLAIM_Z } from '@/lib/quant/excessSharpe'

const MINUS = /[-−]/g
/**
 * "Live"/"live" as a word. Not `\bLive\b`: the badge's visible text and its
 * sr-only description are adjacent text nodes, so textContent reads
 * "Signals: LiveSignals: Data is live…" and `\b` finds no boundary inside
 * "LiveSignals" — that version passed against the defect.
 */
const LIVE_WORD = /\b[Ll]ive(?![a-z])/

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ─── Fixtures ───────────────────────────────────────────────────────────────

function json(payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
}

function backtestPayload(over: Record<string, unknown> = {}) {
  return {
    runId: 'run_test',
    computedAt: new Date().toISOString(),
    signalPath: 'regime-only',
    instruments: [],
    results: [],
    portfolio: {
      avgReturn: null, avgAnnReturn: null, bnhAvg: null, alpha: null,
      sharpeRatio: null, sortinoRatio: null, maxPortfolioDd: null, winRate: null,
      profitFactor: 0, avgTradeReturn: 0, totalTrades: 0, totalInstruments: 0,
      sectorSummary: {}, excludedTickers: [], untradeableTickers: [], excludedMembers: [],
    },
    _cached: false,
    _cachedAt: Date.now(),
    ...over,
  }
}

function liveInstrument(over: Record<string, unknown>) {
  return {
    ticker: 'AAA', sector: 'Test', price: 100, changePct: 0, zone: 'HEALTHY_BULL',
    action: 'HOLD', confidence: 40, rsi14: 50, atrPct: 1, deviationPct: 1, slopePct: 0.01,
    KellyFraction: 0.1, lastDate: '2026-11-27', ...over,
  }
}

function livePayload(over: Record<string, unknown> = {}) {
  return {
    instruments: [
      liveInstrument({ ticker: 'AAA', action: 'BUY', confidence: 75 }),
      liveInstrument({ ticker: 'MMM', action: 'HOLD', confidence: 30 }),
      liveInstrument({ ticker: 'ZZZ', action: 'SELL', confidence: 95 }),
    ],
    summary: { buySignals: 1, holdSignals: 1, sellSignals: 1 },
    _cached: false,
    _cachedAt: Date.now(),
    ...over,
  }
}

/**
 * Route by URL. `/api/backtest/live` is matched BEFORE `/api/backtest`, which
 * is a prefix of it.
 */
function stubFetch(handlers: { backtest: (url: string) => Promise<Response>; live?: () => Promise<Response> }) {
  const fn = vi.fn((input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/backtest/live')) return handlers.live ? handlers.live() : Promise.resolve(json(livePayload()))
    return handlers.backtest(url)
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

const never = () => new Promise<Response>(() => {})

/** The freshness badge: the element whose tooltip is the full description. */
function badge(titleStart: RegExp): HTMLElement {
  return screen.getByTitle(titleStart)
}

// ─── 1. SectorHeatmap: one minus sign (UX-6) ───────────────────────────────

describe('SectorHeatmap renders a negative return with exactly one minus sign', () => {
  const html = renderToStaticMarkup(
    <SectorHeatmap sectorSummary={{ Energy: { annReturn: -0.0004, totalReturn: -0.0012, tickers: ['XOM'] } }} />,
  )

  it('in the aria-label', () => {
    const label = /aria-label="([^"]*)"/.exec(html)?.[1] ?? ''
    expect(label).toContain('0.04%')
    expect(label.match(MINUS)?.length).toBe(1)
  })

  it('in the visible annualised and total figures', () => {
    const container = document.createElement('div')
    container.innerHTML = html
    const ann = Array.from(container.querySelectorAll('div')).find((d) => d.children.length === 0 && d.textContent?.includes('0.04%'))
    const tot = Array.from(container.querySelectorAll('div')).find((d) => d.children.length === 0 && d.textContent?.includes('0.12%'))
    expect(ann?.textContent?.match(MINUS)?.length).toBe(1)
    expect(tot?.textContent?.match(MINUS)?.length).toBe(1)
  })
})

// ─── 2. Progressive render (UX-2) ───────────────────────────────────────────

describe('/backtest renders its shell while /api/backtest is still running', () => {
  it('the h1, the tablist and the Signals tab render with the backtest pending forever', async () => {
    stubFetch({ backtest: never })
    render(<BacktestPage />)

    expect(screen.getByRole('heading', { level: 1, name: 'Institutional Backtest' })).toBeInTheDocument()
    const tablist = screen.getByRole('tablist')
    expect(tablist).toHaveAccessibleName()
    // The KPI area is a skeleton, not a full-page spinner.
    expect(screen.getByText('Loading backtest data…')).toBeInTheDocument()

    fireEvent.click(within(tablist).getByRole('tab', { name: /signals/i }))
    await waitFor(() => expect(screen.getByText('ZZZ')).toBeInTheDocument())
  })

  it('the ticker filter is labelled and each pill\'s remove button is named', async () => {
    stubFetch({ backtest: never })
    render(<BacktestPage />)
    const input = screen.getByPlaceholderText('Search ticker (e.g. AAPL, NVDA)')
    expect(input).toHaveAccessibleName()
    fireEvent.change(input, { target: { value: 'msft' } })
    fireEvent.click(screen.getByRole('button', { name: /Add MSFT/ }))
    expect(screen.getByRole('button', { name: 'Remove MSFT from the filter' })).toBeInTheDocument()
  })
})

describe('a typo\'d ticker is named, not silently dropped (unmatchedTickers)', () => {
  it('names a token the universe does not contain, and does not flag BRK-B', async () => {
    stubFetch({
      backtest: (url) => {
        if (url.includes('tickers=AAPLL')) return Promise.resolve(json(backtestPayload()))
        if (url.includes('tickers=BRK-B')) {
          return Promise.resolve(json(backtestPayload({ instruments: [{ ticker: 'BRK.B', sector: 'Financials', candles: 1300 }] })))
        }
        return Promise.resolve(json(backtestPayload()))
      },
    })
    const { container } = render(<BacktestPage />)
    const input = screen.getByPlaceholderText('Search ticker (e.g. AAPL, NVDA)')

    fireEvent.change(input, { target: { value: 'AAPLL' } })
    fireEvent.click(screen.getByRole('button', { name: /Add AAPLL/ }))
    await waitFor(() => expect(container.textContent).toMatch(/Not in the backtest universe: AAPLL/))

    fireEvent.click(screen.getByRole('button', { name: /Clear all/ }))
    fireEvent.change(input, { target: { value: 'BRK-B' } })
    fireEvent.click(screen.getByRole('button', { name: /Add BRK-B/ }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('tickers=BRK-B'), expect.anything()))
    // Let the BRK-B response land before asserting the absence.
    await waitFor(() => expect(screen.queryByText('Loading backtest data…')).not.toBeInTheDocument())
    await act(async () => { await Promise.resolve() })
    expect(container.textContent).not.toMatch(/Not in the backtest universe/)
  })
})

describe('the page tablist is the shared Tabs primitive', () => {
  it('ArrowRight moves selection and focus to the next tab', async () => {
    stubFetch({ backtest: () => Promise.resolve(json(backtestPayload())) })
    render(<BacktestPage />)
    const tablist = await screen.findByRole('tablist')
    const tabs = within(tablist).getAllByRole('tab')
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    tabs[0].focus()
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' })
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true')
    expect(document.activeElement).toBe(tabs[1])
  })
})

// ─── 3. Freshness (Q161-R3, Q161-R2) ────────────────────────────────────────

describe('the /backtest response badge is an artifact badge fed from _cachedAt', () => {
  it('130 s after the compute it is neither Live nor Stale, and the age is visible', async () => {
    stubFetch({ backtest: () => Promise.resolve(json(backtestPayload({ _cachedAt: Date.now() - 130_000 }))) })
    render(<BacktestPage />)
    await screen.findByRole('tablist')
    await waitFor(() => expect(badge(/seconds old/).textContent).toMatch(/2m 1\ds/))
    const text = badge(/seconds old/).textContent ?? ''
    expect(text).not.toMatch(LIVE_WORD)
    expect(text).not.toMatch(/Stale/)
  })

  it('straight after a compute nothing on the page says "live" off our own clock', async () => {
    stubFetch({ backtest: () => Promise.resolve(json(backtestPayload({ _cachedAt: Date.now() }))) })
    render(<BacktestPage />)
    // Wait for the RESPONSE, not for the shell: "Last computed" renders before
    // any data now, and an assertion run then would pass on an empty page.
    await waitFor(() => expect(badge(/seconds old/).textContent).toMatch(/Computed|Live/))
    expect(document.body.textContent ?? '').not.toMatch(LIVE_WORD)
  })

  it('a response served from the cache is announced: the badge is mounted before it arrives', async () => {
    stubFetch({ backtest: () => Promise.resolve(json(backtestPayload({ _cached: true, _cachedAt: Date.now() - 30_000 }))) })
    render(<BacktestPage />)
    await waitFor(() => {
      const b = badge(/served from cache/)
      expect(within(b).getByRole('status').textContent).toMatch(/now served from cache/)
    })
  })
})

describe('the LiveSignalsPanel badge is an artifact badge with the 60 s TTL', () => {
  it('straight after a compute it does not say Live', async () => {
    stubFetch({ backtest: never, live: () => Promise.resolve(json(livePayload({ _cachedAt: Date.now() }))) })
    render(<LiveSignalsPanel />)
    await screen.findByText('ZZZ')
    expect(badge(/^Signals:/).textContent).not.toMatch(LIVE_WORD)
  })

  it('past the 60 s TTL it reads Stale with its age', async () => {
    stubFetch({ backtest: never, live: () => Promise.resolve(json(livePayload({ _cachedAt: Date.now() - 90_000 }))) })
    render(<LiveSignalsPanel />)
    await screen.findByText('ZZZ')
    expect(badge(/^Signals:/).textContent).toMatch(/Stale · 1m [23]\ds/) // the badge's clock ticks once a second, from its mount
  })

  it('a refresh that comes back cached is announced by the badge\'s own live region', async () => {
    let call = 0
    stubFetch({
      backtest: never,
      live: () => {
        call += 1
        return Promise.resolve(json(call === 1
          ? livePayload({ _cached: false, _cachedAt: Date.now() })
          : livePayload({ _cached: true, _cachedAt: Date.now() - 20_000 })))
      },
    })
    render(<LiveSignalsPanel />)
    await screen.findByText('ZZZ')
    fireEvent.click(screen.getByRole('button', { name: /refresh/i }))
    await waitFor(() => {
      expect(within(badge(/^Signals:/)).getByRole('status').textContent).toMatch(/Signals: now served from cache/)
    })
  })
})

// ─── 4. KPI strip (UX-7, QV-2, EX-1, EX-2) ─────────────────────────────────

// Q-168 red-team R4: CONSISTENT fixtures. lo/hi are the 95% Wilson bounds the
// engine would emit for these wins, n and n_eff, so a test can tell the 95%
// bar from the CLAIM_Z bar. (The earlier fixture paired lo/hi 0.60–0.79 with
// 128/232 = 0.55, which no engine output could produce.)
const interval = (wins = 128, nEff: number | null = 91.7, n = 232) => {
  const w95 = nEff == null ? null : wilsonInterval(wins, n, nEff)
  const iid = wilsonInterval(wins, n, n)
  return {
    n, wins, meanClusterSize: 6.1, clusters: 38, rho: nEff == null ? null : 0.3,
    designEffect: nEff == null ? null : n / nEff, nEff,
    iidLo: iid.lo, iidHi: iid.hi, lo: w95?.lo ?? null, hi: w95?.hi ?? null,
    clusterUnit: 'holding-period-block-61',
    rhoEstimator: 'mean pairwise correlation of daily buy-and-hold returns',
  }
}
const pct1 = (v: number) => (v * 100).toFixed(1)

const exposure = {
  avgGross: 0.0344, maxGross: 0.081, anyPositionShare: 0.985, timeInMarket: 0.224,
  timeInMarketByTicker: {}, avgDeployed: 1, maxDeployed: 2,
}

const strip = {
  totalInstruments: 55, avgReturn: 0.0371, avgAnnReturn: 0.008, bnhAvg: 1.08, alpha: -1.04,
  maxPortfolioDd: 0.0076, winRate: 0.55, totalTrades: 232, portfolioUnavailableReason: null,
  baseRateWinRate: 0.585, winRateInterval: interval(), exposure,
}

describe('KeyMetricsStrip: the win rate is read against its base rate, not 50%', () => {
  it('0.55 against a 0.585 base rate is not green', () => {
    render(<KeyMetricsStrip instrumentCount={55} portfolio={strip} />)
    expect(screen.getByText('55.0%').className).not.toMatch(/emerald|green|cyan/)
  })

  it('the value is coloured identically inside the interval, above it and below it', () => {
    const cls = (winRate: number, wins: number) => {
      const { unmount } = render(<KeyMetricsStrip instrumentCount={55} portfolio={{ ...strip, winRate, winRateInterval: interval(wins) }} />)
      const c = screen.getByText(`${(winRate * 100).toFixed(1)}%`).className
      unmount()
      return c
    }
    const inside = cls(0.55, 128)
    const above = cls(0.86, 200)
    const below = cls(0.30, 70)
    expect(above).toBe(inside)
    expect(below).toBe(inside)
    expect(inside).not.toMatch(/emerald|green|cyan|red|orange|amber/)
  })

  it('the tile shows the base rate, the cluster-adjusted interval, n and n_eff', () => {
    const { container } = render(<KeyMetricsStrip instrumentCount={55} portfolio={strip} />)
    const text = container.textContent ?? ''
    expect(text).toMatch(/base rate 58\.5%/)
    const claim = wilsonInterval(128, 232, 91.7, CLAIM_Z)
    const w95 = wilsonInterval(128, 232, 91.7)
    expect(text).toContain(`${CLAIM_Z}-SE interval ${pct1(claim.lo)}–${pct1(claim.hi)}% (Wilson, on n_eff)`)
    // One interval on the tile: the 95% bounds are not shown beside it.
    expect(text).not.toContain(`${pct1(w95.lo)}–${pct1(w95.hi)}%`)
    expect(text).toMatch(/n = 232/)
    expect(text).toMatch(/n_eff 92/)
  })

  it('the marker fires only when the CLAIM_Z (3-SE) interval excludes the base rate, and is neutral', () => {
    const base = strip.baseRateWinRate
    // 200/232 = 86%: even the 3-SE interval excludes 58.5%.
    expect(wilsonInterval(200, 232, 91.7, CLAIM_Z).lo).toBeGreaterThan(base)
    const { container, unmount } = render(<KeyMetricsStrip instrumentCount={55} portfolio={{ ...strip, winRate: 200 / 232, winRateInterval: interval(200) }} />)
    const marker = within(container).getByText(/differs from base rate at 3 SE/)
    expect(marker.className).not.toMatch(/emerald|green|cyan|red|orange|amber/)
    unmount()
    // The default 128/232 = 55%: both intervals contain 58.5%.
    const again = render(<KeyMetricsStrip instrumentCount={55} portfolio={strip} />)
    expect(again.container.textContent).not.toMatch(/differs from base rate/)
  })

  it('a difference that clears 95% but not 3 SE carries NO marker (the bar is CLAIM_Z, as for Sharpe and I5)', () => {
    const base = strip.baseRateWinRate
    // 162/232 = 69.8%: the 95% interval excludes 58.5%, the 3-SE one does not.
    // Asserted here so the fixture cannot silently stop exercising the gap.
    expect(wilsonInterval(162, 232, 91.7).lo).toBeGreaterThan(base)
    expect(wilsonInterval(162, 232, 91.7, CLAIM_Z).lo).toBeLessThan(base)
    const { container } = render(<KeyMetricsStrip instrumentCount={55} portfolio={{ ...strip, winRate: 162 / 232, winRateInterval: interval(162) }} />)
    expect(container.textContent).not.toMatch(/differs from base rate/)
  })

  it('a missing base rate or interval renders a dash with a reason, never a number', () => {
    const { container } = render(<KeyMetricsStrip instrumentCount={55} portfolio={{ ...strip, baseRateWinRate: null, winRateInterval: interval(128, null) }} />)
    const text = container.textContent ?? ''
    expect(text).toMatch(/base rate —/)
    expect(text).toMatch(/interval not computed/)
    expect(text).not.toMatch(/differs from base rate/)
  })
})

describe('KeyMetricsStrip: exposure, labels, definitions and the MAR colour (EX-2, UX-7)', () => {
  it('renders an Average invested tile from the exposure payload', () => {
    const { container } = render(<KeyMetricsStrip instrumentCount={55} portfolio={strip} />)
    expect(container.textContent).toMatch(/Average invested/)
    expect(container.textContent).toMatch(/3\.4%/)
  })

  it('relabels Portfolio Return as return on capital with idle cash at 0%', () => {
    const { container } = render(<KeyMetricsStrip instrumentCount={55} portfolio={strip} />)
    expect(container.textContent).toMatch(/Return on capital \(idle cash earns 0%\)/)
    expect(container.textContent).not.toMatch(/Portfolio Return/)
  })

  it('every tile carries a glossary key that resolves', () => {
    const { container } = render(<KeyMetricsStrip instrumentCount={55} portfolio={strip} />)
    const tiles = Array.from(container.querySelectorAll('[data-metric-key]'))
    expect(tiles.length).toBe(7)
    for (const t of tiles) expect(getMetric(t.getAttribute('data-metric-key') ?? '')).not.toBeNull()
  })

  it('Return / Max DD >= 1 is not cyan or green: no basket figure sits beside it', () => {
    render(<KeyMetricsStrip instrumentCount={55} portfolio={strip} />)
    // 0.008 / 0.0076 = 1.05
    expect(screen.getByText('1.05').className).not.toMatch(/emerald|green|cyan/)
  })

  it('Return on capital is one neutral colour whatever its sign (red-team R3: it sat green beside a +108% buy-and-hold)', () => {
    const valueClass = (avgReturn: number) => {
      const { container, unmount } = render(<KeyMetricsStrip instrumentCount={55} portfolio={{ ...strip, avgReturn }} />)
      const tile = container.querySelector('[data-metric-key="returnOnCapital"]')
      const cls = tile?.querySelector('.font-mono')?.className ?? 'MISSING'
      unmount()
      return cls
    }
    const up = valueClass(0.0371)
    expect(up).not.toMatch(/emerald|green|cyan|red|orange|amber|MISSING/)
    expect(valueClass(-0.02)).toBe(up)
  })
})

// ─── 5/6. LiveSignalsPanel: sort headers, confidence, copy (UX-9, QV-4, UX-10) ─

describe('LiveSignalsPanel sort headers, confidence encoding and copy', () => {
  it('every sortable header is a button, and activating it toggles aria-sort', async () => {
    stubFetch({ backtest: never })
    render(<LiveSignalsPanel />)
    await screen.findByText('ZZZ')
    const headers = screen.getAllByRole('columnheader')
    const sortable = headers.filter((h) => h.hasAttribute('aria-sort'))
    expect(sortable.length).toBe(11)
    for (const h of sortable) expect(h.querySelector('button')).not.toBeNull()
    const ticker = sortable.find((h) => /Ticker/.test(h.textContent ?? ''))!
    const before = ticker.getAttribute('aria-sort')
    fireEvent.click(ticker.querySelector('button')!)
    expect(ticker.getAttribute('aria-sort')).not.toBe(before)
  })

  it('the default sort is not confidence', async () => {
    stubFetch({ backtest: never })
    render(<LiveSignalsPanel />)
    await screen.findByText('ZZZ')
    const conf = screen.getAllByRole('columnheader').find((h) => /Conf%/.test(h.textContent ?? ''))!
    expect(conf.getAttribute('aria-sort')).toBe('none')
  })

  it('RSI is one neutral colour at 22, 50 and 78 (red-team R5: oversold was green, i.e. "act")', async () => {
    stubFetch({
      backtest: never,
      live: () => Promise.resolve(json(livePayload({ instruments: [
        liveInstrument({ ticker: 'RLO', rsi14: 22 }), liveInstrument({ ticker: 'RMID', rsi14: 50 }), liveInstrument({ ticker: 'RHI', rsi14: 78 }),
      ] }))),
    })
    render(<LiveSignalsPanel />)
    await screen.findByText('RLO')
    const mid = screen.getByText('50.0').className
    expect(screen.getByText('22.0').className).toBe(mid)
    expect(screen.getByText('78.0').className).toBe(mid)
    expect(mid).not.toMatch(/emerald|green|red|orange|amber|cyan/)
  })

  it('the confidence badge has the same class at 75 and at 95', async () => {
    stubFetch({ backtest: never })
    render(<LiveSignalsPanel />)
    await screen.findByText('ZZZ')
    expect(screen.getByText('75').className).toBe(screen.getByText('95').className)
    expect(screen.getByText('95').className).not.toMatch(/emerald|green/)
  })

  it.each([
    ['mostly BUY', { buySignals: 3, holdSignals: 1, sellSignals: 0 }],
    ['mostly SELL', { buySignals: 1, holdSignals: 0, sellSignals: 3 }],
    ['mostly HOLD', { buySignals: 1, holdSignals: 8, sellSignals: 1 }],
  ])('the regime summary (%s) states counts, not buy/sell verbs', async (_name, summary) => {
    stubFetch({ backtest: never, live: () => Promise.resolve(json(livePayload({ summary }))) })
    const { container } = render(<LiveSignalsPanel />)
    await screen.findByText('ZZZ')
    expect(container.textContent).not.toMatch(/selective buying|corrections|awaiting setups|risk-off|digestion/i)
  })
})

// ─── InstrumentTable: the shared sort header, and string columns that sort ──

describe('InstrumentTable sort headers use SortableTh and the string columns sort', () => {
  const r = (ticker: string, sector: string) => ({
    ticker, sector, initialPrice: 100, finalPrice: 110, totalReturn: 0.05, annualizedReturn: 0.012,
    sharpeRatio: 0.9, sortinoRatio: 1.2, comparatorSharpe: 0.8, comparatorSortino: 1.1, sharpeDiff: 0.1,
    sharpeDiffSE: 0.3, sharpeDiffZ: 0.3, avgGrossExposure: 0.03, maxDrawdown: 0.02, winRate: 0.6,
    profitFactor: 1.4, avgTradeReturn: 0.01, totalTrades: 3, closedTrades: [], openTrade: null,
    dailyReturns: [], equityCurve: [1, 2], equityDates: ['2026-01-05', '2026-01-06'], positionValueCurve: [0, 0],
    lastBarDate: '2026-01-06', days: 1200, confidenceAvg: 70, bnhReturn: 0.4, excessReturn: -0.35, unaffordableEntries: 0,
  })

  it('activating Ticker orders rows alphabetically, and aria-sort follows', async () => {
    const { default: InstrumentTable } = await import('@/components/backtest/InstrumentTable')
    const results = [r('ZZZ', 'Energy'), r('AAA', 'Tech'), r('MMM', 'Health')] as unknown as Parameters<typeof InstrumentTable>[0]['results']
    const { container } = render(<InstrumentTable results={results} sectorColors={{}} />)
    const tickerTh = screen.getAllByRole('columnheader').find((h) => /^Ticker/.test(h.textContent ?? ''))!
    fireEvent.click(within(tickerTh).getByRole('button', { name: 'Ticker' }))
    expect(tickerTh.getAttribute('aria-sort')).toBe('ascending')
    const order = Array.from(container.querySelectorAll('tbody tr')).map((tr) => tr.querySelector('td')?.textContent?.trim().slice(0, 3))
    expect(order).toEqual(['AAA', 'MMM', 'ZZZ'])
  })
})

describe('a selection that matched no instrument is not described as instruments that failed', () => {
  it('with zero instruments backtested, the strip does not say "none of the 0 … never opened a position"', () => {
    const { container } = render(<KeyMetricsStrip instrumentCount={0} selectionMatchedNothing portfolio={{ ...strip, totalInstruments: 0 }} />)
    const text = container.textContent ?? ''
    expect(text).toMatch(/No portfolio figures/)
    expect(text).not.toMatch(/none of the 0/)
    expect(text).toMatch(/matched no backtested instrument/)
  })
})

describe('zero instruments is blamed on the selection only when the selection matched nothing (red-team R8, I2)', () => {
  it('without it (no filter, or members with too little history) the strip does not blame a selection', () => {
    const { container } = render(<KeyMetricsStrip instrumentCount={0} portfolio={{ ...strip, totalInstruments: 0 }} />)
    const text = container.textContent ?? ''
    expect(text).toMatch(/no instrument had enough price history to backtest/)
    expect(text).not.toMatch(/selection/)
  })

  it('the page passes it only when every filter token is unmatched', async () => {
    stubFetch({ backtest: () => Promise.resolve(json(backtestPayload())) })
    render(<BacktestPage />)
    await waitFor(() => expect(screen.getByTestId('no-portfolio').textContent).toMatch(/no instrument had enough price history/))
    const input = screen.getByPlaceholderText('Search ticker (e.g. AAPL, NVDA)')
    fireEvent.change(input, { target: { value: 'ZZZZ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.getByTestId('no-portfolio').textContent).toMatch(/the selection matched no backtested instrument/))
  })
})

describe('a comma-separated entry becomes one pill per ticker (the route splits on commas too)', () => {
  it('"AAPL,MSFT" adds two pills and raises no unmatched notice when both come back', async () => {
    stubFetch({
      backtest: (url) => Promise.resolve(json(url.includes('tickers=')
        ? backtestPayload({ instruments: [{ ticker: 'AAPL', sector: 'Technology', candles: 1300 }, { ticker: 'MSFT', sector: 'Technology', candles: 1300 }] })
        : backtestPayload())),
    })
    const { container } = render(<BacktestPage />)
    const input = screen.getByPlaceholderText('Search ticker (e.g. AAPL, NVDA)')
    fireEvent.change(input, { target: { value: 'AAPL,MSFT' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByRole('button', { name: 'Remove AAPL from the filter' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove MSFT from the filter' })).toBeInTheDocument()
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('tickers=AAPL,MSFT'), expect.anything()))
    await waitFor(() => expect(screen.queryByText('Loading backtest data…')).not.toBeInTheDocument())
    expect(container.textContent).not.toMatch(/Not in the backtest universe/)
  })

  it('each token is URL-encoded, so "&" or "#" in one cannot swallow the next (red-team R9)', async () => {
    stubFetch({ backtest: () => Promise.resolve(json(backtestPayload())) })
    render(<BacktestPage />)
    const input = screen.getByPlaceholderText('Search ticker (e.g. AAPL, NVDA)')
    fireEvent.change(input, { target: { value: 'A&B,AAPL' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('tickers=A%26B,AAPL'), expect.anything()))
  })
})

describe('per-instrument win rates are not green against 50% either (QV-2)', () => {
  const res = (ticker: string, winRate: number) => ({
    ticker, sector: 'Tech', initialPrice: 100, finalPrice: 110, totalReturn: 0.05, annualizedReturn: 0.012,
    sharpeRatio: 0.9, sortinoRatio: 1.2, comparatorSharpe: 0.8, comparatorSortino: 1.1, sharpeDiff: 0.1,
    sharpeDiffSE: 0.3, sharpeDiffZ: 0.3, avgGrossExposure: 0.03, maxDrawdown: 0.02, winRate,
    profitFactor: 1.4, avgTradeReturn: 0.01, totalTrades: 4, closedTrades: [], openTrade: null,
    dailyReturns: [], equityCurve: [1, 2], equityDates: ['2026-01-05', '2026-01-06'], positionValueCurve: [0, 0],
    lastBarDate: '2026-01-06', days: 1200, confidenceAvg: 70, bnhReturn: 0.4, excessReturn: -0.35, unaffordableEntries: 0,
  })

  it('InstrumentTable and AnalysisTab colour 75% and 25% identically', async () => {
    const { default: InstrumentTable } = await import('@/components/backtest/InstrumentTable')
    const { AnalysisTab } = await import('@/components/backtest/AnalysisTab')
    const results = [res('HIW', 0.75), res('LOW', 0.25)] as unknown as Parameters<typeof InstrumentTable>[0]['results']
    for (const ui of [<InstrumentTable key="i" results={results} sectorColors={{}} />, <AnalysisTab key="a" results={results} sectorColors={{}} excludedMembers={[]} />]) {
      const { unmount } = render(ui)
      const hi = screen.getAllByText('75%').map((e) => e.className)
      const lo = screen.getAllByText('25%').map((e) => e.className)
      for (const c of [...hi, ...lo]) expect(c).not.toMatch(/emerald|green/)
      unmount()
    }
  })
})
