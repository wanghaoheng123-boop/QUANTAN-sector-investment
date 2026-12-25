/**
 * Q-167 stage 1 — U1 (date-aligned portfolio combine, QV-5/EX-4/EX-6) and
 * U2 (zero-trade win rate, QV-2).
 *
 * The portfolio combine summed per-instrument equity curves by ARRAY POSITION
 * from the end. Two things broke that silently on the committed fixtures:
 *   - CAT's data ended weeks before the other 54, so its whole curve sat
 *     shifted against theirs;
 *   - core.ts pushes one extra mark when a position is still open at the end,
 *     so every open-at-end instrument was one session off for its whole history.
 * Annualisation also switched the WHOLE portfolio to a 365-bar year as soon as
 * any crypto member was combinable.
 *
 * The signal is scripted (BUY on chosen bars, HOLD otherwise) exactly as in
 * engineExits.test.ts; everything after the signal is the production engine.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as SignalsModule from '@/lib/backtest/signals'

const BUY_BARS = new Set<number>()

vi.mock('@/lib/backtest/signals', async (importOriginal) => {
  const actual = await importOriginal<typeof SignalsModule>()
  const scripted: typeof actual.resolveBacktestSignal = (ticker, date, price, closes) => {
    const action = BUY_BARS.has(closes.length - 1) ? 'BUY' : 'HOLD'
    const regime = {
      zone: 'SCRIPTED', dipSignal: 'INSUFFICIENT_DATA', deviationPct: null, slopePct: null,
      slopePositive: null, action, confidence: 50, label: '__SYNTHETIC__ scripted',
    } as const
    return {
      ...actual.resolveBacktestSignal(ticker, date, price, [price], [], [], {}),
      ticker, date, price, regime, confirms: [], action, confidence: 50,
      KellyFraction: 0.15, reason: '__SYNTHETIC__ scripted signal',
    }
  }
  return { ...actual, resolveBacktestSignal: scripted }
})

const engine = await import('@/lib/backtest/engine')
const { backtestInstrument, aggregatePortfolio, BACKTEST_WARMUP_BARS } = engine
type BacktestResult = ReturnType<typeof backtestInstrument>
type Row = Parameters<typeof backtestInstrument>[2][number]

const W = BACKTEST_WARMUP_BARS
const DAY = 86_400
const DAY_MS = DAY * 1000
const T0 = Date.UTC(2020, 0, 1) / 1000

function rows(n: number, base: number, path: Record<number, number> = {}): Row[] {
  return Array.from({ length: n }, (_, i) => {
    const p = path[i] ?? base
    return { time: T0 + i * DAY, open: p, high: p, low: p, close: p, volume: 1_000 }
  })
}
const dateOf = (i: number) => new Date((T0 + i * DAY) * 1000).toISOString().slice(0, 10)

beforeEach(() => BUY_BARS.clear())

// ─── Hand-built dated results ────────────────────────────────────────────────

/** `n` consecutive weekdays ending at `end` (inclusive), ascending. */
function weekdays(n: number, end: string): string[] {
  const out: string[] = []
  let t = Date.parse(`${end}T00:00:00Z`)
  while (out.length < n) {
    const d = new Date(t).getUTCDay()
    if (d !== 0 && d !== 6) out.unshift(new Date(t).toISOString().slice(0, 10))
    t -= DAY_MS
  }
  return out
}
/** `n` consecutive calendar days ending at `end` (inclusive), ascending. */
function calendarDays(n: number, end: string): string[] {
  const t = Date.parse(`${end}T00:00:00Z`)
  return Array.from({ length: n }, (_, i) => new Date(t - (n - 1 - i) * DAY_MS).toISOString().slice(0, 10))
}
const elapsedDays = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS

function dated(over: Partial<BacktestResult> & { ticker: string; equityCurve: number[]; equityDates: string[] }): BacktestResult {
  const n = over.equityCurve.length
  return {
    sector: 'Technology', initialPrice: 100, finalPrice: 100,
    totalReturn: 0, annualizedReturn: 0, sharpeRatio: null, sortinoRatio: null,
    maxDrawdown: 0, winRate: null, profitFactor: 0, avgTradeReturn: 0,
    totalTrades: 0, closedTrades: [], openTrade: null, dailyReturns: [],
    bnhCurve: over.equityCurve.map((_, k) => 100 + k),
    positionValueCurve: Array(n).fill(0),
    lastBarDate: over.equityDates[over.equityDates.length - 1],
    days: 400, confidenceAvg: 0, bnhReturn: 0, excessReturn: 0, unaffordableEntries: 0,
    ...over,
  } as BacktestResult
}

const END = '2026-11-27' // a Friday

// ─── U1: core.ts marks carry their dates ────────────────────────────────────

describe('U1 core: every equity mark is dated, and position value is recorded per mark', () => {
  // Q-167 F3 MIGRATION: this test was "last mark at the penultimate bar" and
  // pinned the convention that ended the dated portfolio window one session
  // before the data. A flat member's equity at the final bar is its cash — an
  // observation, not a forward fill — so it is now marked there too.
  it('flat at the end: seed dated at the last warm-up bar, last mark at the FINAL bar (its cash)', () => {
    BUY_BARS.add(W + 5)
    const L = W + 120
    const r = backtestInstrument('TST', 'Test', rows(L, 100, { [L - 1]: 107 }))
    expect(r.closedTrades.map((t) => t.exitReason)).toEqual(['time_exit'])
    expect(r.equityDates).toHaveLength(r.equityCurve.length)
    expect(r.positionValueCurve).toHaveLength(r.equityCurve.length)
    expect(r.bnhCurve).toHaveLength(r.equityCurve.length)
    // seed + one mark per signal bar W … L-2 + the final-bar mark
    expect(r.equityCurve).toHaveLength(L - W + 1)
    expect(r.equityDates[0]).toBe(dateOf(W - 1))
    expect(r.equityDates[r.equityDates.length - 1]).toBe(dateOf(L - 1))
    expect(r.equityDates[r.equityDates.length - 2]).toBe(dateOf(L - 2))
    expect(r.lastBarDate).toBe(dateOf(L - 1))
    const n = r.equityCurve.length
    expect(r.equityCurve[n - 1]).toBe(r.equityCurve[n - 2])  // flat: cash, unchanged
    expect(r.positionValueCurve[n - 1]).toBe(0)
    expect(r.bnhCurve![n - 1]).toBe(107)                        // B&H marked at the final close
    for (let k = 1; k < r.equityDates.length; k++) expect(r.equityDates[k] > r.equityDates[k - 1]).toBe(true)
    // Held from the entry mark (signal bar W+5) through the mark before the
    // exit mark: 61 marks, matching the 61-bar open-to-open hold.
    const held = r.positionValueCurve.filter((v) => v > 0).length
    expect(held).toBe(61)
    expect(r.positionValueCurve[r.equityDates.indexOf(dateOf(W + 5))]).toBe(150 * 100)
    expect(r.positionValueCurve[r.equityDates.indexOf(dateOf(W + 66))]).toBe(0)
  })

  it('open at the end: the end-of-data close is dated at the final bar, and the curve is as long as a flat one', () => {
    BUY_BARS.add(W + 100)
    const L = W + 120
    const r = backtestInstrument('TST', 'Test', rows(L, 100))
    expect(r.closedTrades.map((t) => t.exitReason)).toEqual(['end_of_data'])
    expect(r.equityDates).toHaveLength(r.equityCurve.length)
    expect(r.equityCurve).toHaveLength(L - W + 1)
    expect(r.equityDates[r.equityDates.length - 1]).toBe(dateOf(L - 1))
    expect(r.equityDates[r.equityDates.length - 2]).toBe(dateOf(L - 2))
    expect(r.lastBarDate).toBe(dateOf(L - 1))
  })
})

describe('F7: the B&H seed mark is priced at the date it carries', () => {
  it('bnhCurve[0] is the last warm-up close, not the first traded close', () => {
    const r = backtestInstrument('TST', 'Test', rows(W + 120, 100, { [W - 1]: 95 }))
    expect(r.equityDates[0]).toBe(dateOf(W - 1))
    expect(r.bnhCurve![0]).toBe(95)
    expect(r.bnhCurve![1]).toBe(100)
  })
})

// ─── U2: zero-trade win rate ─────────────────────────────────────────────────

describe('U2: a win rate with no trades is null, not 0%', () => {
  it('an instrument that never trades has winRate null', () => {
    const r = backtestInstrument('TST', 'Test', rows(W + 120, 100))
    expect(r.totalTrades).toBe(0)
    expect(r.winRate).toBeNull()
  })

  it('a short-history stub has winRate null', () => {
    expect(backtestInstrument('TST', 'Test', rows(100, 100)).winRate).toBeNull()
  })

  it('one losing trade is a measured 0, not null', () => {
    BUY_BARS.add(W + 5)
    const r = backtestInstrument('TST', 'Test', rows(W + 120, 100))
    expect(r.totalTrades).toBe(1)
    expect(r.winRate).toBe(0)
  })

  it('the portfolio win rate with no trades is null', () => {
    expect(aggregatePortfolio([]).winRate).toBeNull()
    const r = backtestInstrument('TST', 'Test', rows(W + 120, 100))
    expect(aggregatePortfolio([r]).winRate).toBeNull()
  })
})

// ─── U1: the combine is by date ──────────────────────────────────────────────

describe('U1 combine: a member whose data ends early is excluded and named, not shifted', () => {
  const aDates = weekdays(50, END)
  const a = dated({ ticker: 'AAA', equityCurve: aDates.map((_, k) => 100_000 + 100 * k), equityDates: aDates })

  // Q-167 F5: staleness needs a reference that one member cannot set alone,
  // so it is assessed only with at least three dated members.
  const a2 = dated({ ticker: 'AA2', equityCurve: aDates.map(() => 300_000), equityDates: aDates })

  it('5 sessions stale (3 members) → excluded, named with its last date; the portfolio is the fresh members', () => {
    const bDates = weekdays(50, END).slice(0, 45) // same start, ends 5 sessions before END
    const b = dated({ ticker: 'BBB', sector: 'Energy', equityCurve: bDates.map((_, k) => 200_000 + 1_000 * k), equityDates: bDates })
    const s = aggregatePortfolio([a, a2, b])
    // End-aligned by index BBB's last value sat in END's slot, five sessions
    // after its data stopped (2 members: 348,900 instead of 104,900).
    expect(s.finalCapital).toBe(104_900 + 300_000)
    expect(s.initialCapital).toBe(400_000)
    expect(s.totalInstruments).toBe(2)
    expect(s.excludedMembers).toEqual([
      { ticker: 'BBB', reason: 'stale', lastBarDate: bDates[44], sessionsBehind: 5 },
    ])
    expect(s.staleness).toMatchObject({ assessed: true, referenceLastDate: END })
    expect(s.sectorReturns.Energy).toBeUndefined()
  })

  it('2 members: staleness is NOT assessed (the upper median would be the max); nothing is forward-filled', () => {
    const bDates = weekdays(50, END).slice(0, 45)
    const b = dated({ ticker: 'BBB', sector: 'Energy', equityCurve: bDates.map((_, k) => 200_000 + 1_000 * k), equityDates: bDates })
    const s = aggregatePortfolio([a, b])
    expect(s.excludedMembers).toEqual([])
    expect(s.staleness.assessed).toBe(false)
    expect(s.staleness.notAssessedReason).toMatch(/fewer than 3/)
    // Included up to its last date: the common window ends there.
    expect(s.annualisationBasis?.endDate).toBe(bDates[44])
    expect(s.finalCapital).toBe(100_000 + 100 * 44 + 200_000 + 1_000 * 44)
  })

  it('a 7-day member does not turn a 2-session equity lag into 4 (sessions count on the weekday calendar)', () => {
    const SUN = '2026-11-29'
    const cDates = calendarDays(70, SUN)
    const c1 = dated({ ticker: 'BTC', sector: 'Crypto', equityCurve: cDates.map(() => 1), equityDates: cDates })
    const c2 = dated({ ticker: 'ETH', sector: 'Crypto', equityCurve: cDates.map(() => 1), equityDates: cDates })
    const wed = weekdays(52, END).slice(0, 50) // ends Wednesday, 2 trading sessions before Friday END
    const e2 = dated({ ticker: 'LAG', equityCurve: wed.map(() => 1), equityDates: wed })
    // Upper median of [Sun, Sun, Fri, Wed] is Sunday. On the union calendar
    // Thu, Fri, Sat, Sun = 4 > 3 would exclude LAG; on the weekday calendar it is 2.
    const s = aggregatePortfolio([c1, c2, a, e2])
    expect(s.staleness).toMatchObject({ assessed: true, referenceLastDate: SUN, sessionCalendar: 'regular-weekday-members' })
    expect(s.excludedMembers).toEqual([])
    expect(s.totalInstruments).toBe(4)
  })

  it(`lagging exactly the threshold is included and the window ends at its last date; one more is excluded`, () => {
    const max = engine.STALE_MEMBER_MAX_SESSIONS
    const atMax = weekdays(50 + max, END).slice(0, 50)
    const b = dated({ ticker: 'BBB', equityCurve: atMax.map(() => 200_000), equityDates: atMax })
    const s = aggregatePortfolio([a, a2, b])
    expect(s.excludedMembers).toEqual([])
    expect(s.totalInstruments).toBe(3)
    expect(s.annualisationBasis?.endDate).toBe(atMax[49])
    expect(s.finalCapital).toBe(100_000 + 100 * (49 - max) + 300_000 + 200_000)

    const past = weekdays(51 + max, END).slice(0, 50)
    const c = dated({ ticker: 'CCC', equityCurve: past.map(() => 200_000), equityDates: past })
    const s2 = aggregatePortfolio([a, a2, c])
    expect(s2.excludedMembers.map((m) => [m.ticker, m.sessionsBehind])).toEqual([['CCC', max + 1]])
    expect(s2.totalInstruments).toBe(2)
  })

  it('a member with no usable dates is excluded and named, never end-aligned', () => {
    const undated = { ...dated({ ticker: 'UND', equityCurve: aDates.map(() => 1), equityDates: aDates }), equityDates: [] as string[] }
    const s = aggregatePortfolio([a, undated])
    expect(s.excludedMembers).toEqual([{ ticker: 'UND', reason: 'undated', lastBarDate: aDates[49], sessionsBehind: null }])
    expect(s.finalCapital).toBe(104_900)
  })

  it('the stale member is out of EVERY figure: trades, win rate, sectors, base rate', () => {
    const bDates = weekdays(60, END).slice(0, 50)
    const win = { date: '2026-06-01', ticker: 'BBB', sector: 'Energy', action: 'BUY' as const, entryPrice: 100, exitPrice: 120, shares: 10, value: 1000, regime: 'x', dipSignal: 'x', confidence: 50, pnlPct: 0.2, reason: 'x', exitReason: 'time_exit' as const, exitDate: '2026-08-01', netPnl: null }
    const loss = { ...win, ticker: 'AAA', sector: 'Technology', exitPrice: 90, pnlPct: -0.1 }
    const aT = { ...a, closedTrades: [loss], totalTrades: 1 }
    const b = dated({ ticker: 'BBB', sector: 'Energy', equityCurve: bDates.map(() => 1), equityDates: bDates, closedTrades: [win], totalTrades: 1 })
    const base = new Map([
      ['AAA', { n: 10, netWins: 6, unpriced: 0 }],
      ['AA2', { n: 10, netWins: 4, unpriced: 0 }],
      ['BBB', { n: 10, netWins: 0, unpriced: 0 }],
    ])
    const s = aggregatePortfolio([aT, a2, b], { baseRateByTicker: base })
    expect(s.excludedMembers.map((m) => m.ticker)).toEqual(['BBB'])
    expect(s.totalTrades).toBe(1)
    expect(s.winRate).toBe(0)
    expect(Object.keys(s.sectorReturns)).toEqual(['Technology'])
    expect(s.baseRateWinRate).toBeCloseTo(0.5, 12)
    expect(s.baseRateSample).toEqual({ n: 20, netWins: 10, unpriced: 0 })
  })

  it('no base-rate counts supplied (or one missing) → base rate MISSING, not 0', () => {
    expect(aggregatePortfolio([a]).baseRateWinRate).toBeNull()
    expect(aggregatePortfolio([a], { baseRateByTicker: new Map() }).baseRateWinRate).toBeNull()
  })
})

describe('U1 combine: an open position at the end no longer shifts its member by one session', () => {
  it('a dip on the same date in two members lands on the same combined mark', () => {
    const L = W + 120
    const dip = { [W + 80]: 90 }
    BUY_BARS.add(W + 60)                       // filled W+61, still open at the end
    const open = backtestInstrument('OPN', 'Test', rows(L, 100, dip))
    BUY_BARS.clear()
    BUY_BARS.add(W + 40)                       // filled W+41, time exit fills W+102
    const flat = backtestInstrument('FLT', 'Test', rows(L, 100, dip))
    expect(open.closedTrades[0].exitReason).toBe('end_of_data')
    expect(flat.closedTrades[0].exitReason).toBe('time_exit')
    // Q-167 F3: equal lengths now — the flat member is marked at the final bar too.
    expect(open.equityCurve.length).toBe(flat.equityCurve.length)

    const s = aggregatePortfolio([open, flat])
    // Both 150-share positions lose $1,500 on the dip date, together: the
    // drawdown is the SUM (≈ 3,000 / 199,967). End-aligned by index, the
    // open member's dip landed one mark earlier than the flat one's, so the
    // two halves never coincided (measured against the fd803af engine: 0.007665, about half).
    expect(s.maxDrawdown).toBeGreaterThan(2 * 1_500 / 200_100)
    // Q-167 F3 MIGRATION: was dateOf(L - 2) — the window ended a session before the data.
    expect(s.annualisationBasis?.endDate).toBe(dateOf(L - 1))

    // Oracle: sum the two curves on matching DATES.
    const byDate = (r: BacktestResult) => new Map(r.equityDates.map((d, k) => [d, r.equityCurve[k]]))
    const mo = byDate(open)
    const mf = byDate(flat)
    const common = [...mo.keys()].filter((d) => mf.has(d)).sort()
    const combined = common.map((d) => mo.get(d)! + mf.get(d)!)
    let peak = combined[0]
    let dd = 0
    for (const v of combined) { peak = Math.max(peak, v); dd = Math.max(dd, (peak - v) / peak) }

    expect(s.maxDrawdown).toBeCloseTo(dd, 12)
    expect(s.finalCapital).toBe(mo.get(dateOf(L - 1))! + mf.get(dateOf(L - 1))!)
  })
})

describe('R7: the B&H comparator starts at the first signal bar, not the seed session', () => {
  it('when members share a window, headline bnhAvg equals the mean per-instrument bnhReturn', () => {
    const L = W + 150
    const series = (base: number, g: number, divEvery: number): Row[] => Array.from({ length: L }, (_, i) => {
      const p = base * (1 + g) ** i
      return { time: T0 + i * DAY, open: p, high: p, low: p, close: p, volume: 1_000, ...(i % divEvery === 7 ? { dividend: 0.5 } : {}) }
    })
    BUY_BARS.add(W + 10)
    const rs = [
      backtestInstrument('AAA', 'Test', series(100, 0.001, 30)),
      backtestInstrument('BBB', 'Test', series(50, -0.0005, 45)),
      backtestInstrument('CCC', 'Test', series(20, 0.002, 60)),
    ]
    const s = aggregatePortfolio(rs)
    const mean = rs.reduce((acc, r) => acc + r.bnhReturn, 0) / rs.length
    expect(s.bnhAvg).toBeCloseTo(mean, 12)
    expect(s.alpha).toBeCloseTo(s.totalReturn! - mean, 12)
    expect(s.portfolioWindow).toMatchObject({ startDate: dateOf(W - 1), bnhStartDate: dateOf(W), endDate: dateOf(L - 1) })
  })
})

describe('R9: the window end, and who set it, are reported', () => {
  const aDates = weekdays(100, END)
  const a = dated({ ticker: 'AAA', equityCurve: aDates.map(() => 100_000), equityDates: aDates })

  it('2 members, one 34 sessions behind: not assessed, and the window end names the member that set it', () => {
    const bDates = aDates.slice(0, 66)
    const s = aggregatePortfolio([a, dated({ ticker: 'BBB', equityCurve: bDates.map(() => 100_000), equityDates: bDates })])
    expect(s.staleness.assessed).toBe(false)
    expect(s.portfolioWindow).toMatchObject({
      endDate: bDates[65], newestLastBarDate: END, endSessionsBehindNewest: 34, endSetBy: ['BBB'],
    })
  })

  it('1 fresh + 2 stale: the stale pair set the reference, so nothing is excluded — and the window end says so', () => {
    const st = aDates.slice(0, 95)
    const s = aggregatePortfolio([
      a,
      dated({ ticker: 'BBB', equityCurve: st.map(() => 100_000), equityDates: st }),
      dated({ ticker: 'CCC', equityCurve: st.map(() => 100_000), equityDates: st }),
    ])
    expect(s.staleness).toMatchObject({ assessed: true, referenceLastDate: st[94] })
    expect(s.excludedMembers).toEqual([])
    expect(s.portfolioWindow).toMatchObject({
      endDate: st[94], newestLastBarDate: END, endSessionsBehindNewest: 5, endSetBy: ['BBB', 'CCC'],
    })
  })
})

describe('U1/EX-6 annualisation: elapsed calendar time, not a membership-dependent bar count', () => {
  const eDates = weekdays(60, END)
  const cDates = calendarDays(elapsedDays(eDates[0], END) + 1, END)
  const equity = dated({ ticker: 'EQ', equityCurve: eDates.map((_, k) => 100_000 + 200 * k), equityDates: eDates })
  const cryptoCurve = cDates.map((_, k) => 100_000 + 50 * k)

  it('a mixed equity/crypto portfolio is annualised on elapsed days / 365.25', () => {
    const btc = dated({ ticker: 'BTC', sector: 'Crypto', equityCurve: cryptoCurve, equityDates: cDates })
    const s = aggregatePortfolio([equity, btc])
    const days = elapsedDays(eDates[0], END)
    const years = days / 365.25
    // The crypto member is sampled on the equity dates (no forward fill, no
    // weekend marks summed against weekday marks).
    const cAt = (d: string) => cryptoCurve[cDates.indexOf(d)]
    const start = equity.equityCurve[0] + cAt(eDates[0])
    const end = equity.equityCurve[59] + cAt(END)
    expect(s.totalReturn).toBeCloseTo(end / start - 1, 12)
    expect(s.annualisationBasis).toMatchObject({ startDate: eDates[0], endDate: END, elapsedDays: days })
    expect(s.annualisationBasis!.years).toBeCloseTo(years, 12)
    expect(s.annualisationBasis!.periodsPerYear).toBeCloseTo(59 / years, 9)
    expect(s.annualizedReturn).toBeCloseTo((end / start) ** (1 / years) - 1, 10)
  })

  it('relabelling the crypto member as an equity changes nothing', () => {
    const asCrypto = aggregatePortfolio([equity, dated({ ticker: 'BTC', sector: 'Crypto', equityCurve: cryptoCurve, equityDates: cDates })])
    const asEquity = aggregatePortfolio([equity, dated({ ticker: 'XYZ', sector: 'Technology', equityCurve: cryptoCurve, equityDates: cDates })])
    expect(asCrypto.annualizedReturn).toBe(asEquity.annualizedReturn)
    expect(asCrypto.sharpeRatio).toBe(asEquity.sharpeRatio)
    expect(asCrypto.annualisationBasis).toEqual(asEquity.annualisationBasis)
  })
})

// ─── U3/U4 in the summary ────────────────────────────────────────────────────

describe('U3/U4 summary fields', () => {
  const dates = weekdays(50, END)

  it('exposure is position value over equity on the dated combine', () => {
    const pvA = dates.map((_, k) => (k >= 20 && k < 30 ? 15_000 : 0))
    const a = dated({ ticker: 'AAA', equityCurve: dates.map(() => 100_000), equityDates: dates, positionValueCurve: pvA })
    const b = dated({ ticker: 'BBB', equityCurve: dates.map(() => 100_000), equityDates: dates })
    const s = aggregatePortfolio([a, b])
    expect(s.exposure).not.toBeNull()
    expect(s.exposure!.avgGross).toBeCloseTo((10 * 15_000 / 200_000) / 50, 12)
    expect(s.exposure!.maxGross).toBeCloseTo(0.075, 12)
    expect(s.exposure!.anyPositionShare).toBeCloseTo(0.2, 12)
    expect(s.exposure!.timeInMarket).toBeCloseTo(0.1, 12)
    expect(s.exposure!.timeInMarketByTicker).toEqual({ AAA: 0.2, BBB: 0 })
  })

  it('F1: trades are clustered by ONE HOLDING PERIOD (61 trading bars), not by calendar month', () => {
    const long = weekdays(200, END)
    const wave = long.map((_, k) => 100 * (1 + 0.01 * Math.sin(k)))
    const picks = [2, 25, 50].map((i) => long[i])
    // Three different calendar months — month clustering would see m̄ = 1, DEFF = 1.
    expect(new Set(picks.map((d) => d.slice(0, 7))).size).toBe(3)
    const t = { ticker: 'AAA', sector: 'Technology', action: 'BUY' as const, entryPrice: 100, exitPrice: 120, shares: 10, value: 1000, regime: 'x', dipSignal: 'x', confidence: 50, pnlPct: 0.2, reason: 'x', exitReason: 'time_exit' as const, exitDate: null, netPnl: null }
    const a = dated({ ticker: 'AAA', equityCurve: long.map(() => 100_000), equityDates: long, bnhCurve: wave, closedTrades: [{ ...t, date: picks[0] }, { ...t, date: picks[1] }] })
    const b = dated({ ticker: 'BBB', equityCurve: long.map(() => 100_000), equityDates: long, bnhCurve: wave.map((v) => v * 2), closedTrades: [{ ...t, date: picks[2] }] })
    const ci = aggregatePortfolio([a, b]).winRateInterval!
    expect(ci.clusterUnit).toBe('holding-period-block-61')
    expect(ci.rhoEstimator).toMatch(/proxy/)
    expect(ci.clusters).toBe(1)
    expect(ci.meanClusterSize).toBe(3)
    expect(ci.designEffect!).toBeCloseTo(3, 9)   // 1 + (3 − 1)·ρ with ρ = 1
    expect(ci.nEff!).toBeCloseTo(1, 9)
  })

  it('Q-190: a weekday on which only a round-the-clock member has a bar does not lengthen the holding-period blocks', () => {
    const holidays = [10, 20, 30, 40, 50]
    const stockDays = weekdays(64, END).filter((_, i) => !holidays.includes(i)) // 59 sessions: one block of 61
    const coinDays = calendarDays(90, END) // counts all 65 weekdays: two blocks
    const t = { ticker: 'AAA', sector: 'Technology', action: 'BUY' as const, entryPrice: 100, exitPrice: 120, shares: 10, value: 1000, regime: 'x', dipSignal: 'x', confidence: 50, pnlPct: 0.2, reason: 'x', exitReason: 'time_exit' as const, exitDate: null, netPnl: null }
    const stock = dated({ ticker: 'AAA', equityCurve: stockDays.map(() => 100_000), equityDates: stockDays, closedTrades: [{ ...t, date: stockDays[0] }, { ...t, date: stockDays[58] }] })
    const coin = dated({ ticker: 'BTC', sector: 'Crypto', equityCurve: coinDays.map(() => 100_000), equityDates: coinDays })
    expect(aggregatePortfolio([stock, coin]).winRateInterval!.clusters).toBe(1)
  })

  it('Q-190: a member left out as stale does not lengthen the blocks either', () => {
    const holidays = [10, 20, 30, 40, 50]
    const all = weekdays(64, END)
    const days = all.filter((_, i) => !holidays.includes(i)) // 59 sessions: one block of 61
    const t = { ticker: 'AAA', sector: 'Technology', action: 'BUY' as const, entryPrice: 100, exitPrice: 120, shares: 10, value: 1000, regime: 'x', dipSignal: 'x', confidence: 50, pnlPct: 0.2, reason: 'x', exitReason: 'time_exit' as const, exitDate: null, netPnl: null }
    const on = (ticker: string, d: string[], closedTrades: (typeof t & { date: string })[] = []) =>
      dated({ ticker, equityCurve: d.map(() => 100_000), equityDates: d, closedTrades })
    const s = aggregatePortfolio([
      on('AAA', days, [{ ...t, date: days[0] }, { ...t, date: days[58] }]), on('BBB', days), on('CCC', days),
      on('OLD', all.slice(0, 55)), // another exchange: open on the five holidays
    ])
    expect(s.excludedMembers.map((m) => m.ticker)).toEqual(['OLD'])
    expect(s.winRateInterval!.clusters).toBe(1)
  })

  it('names the calendar it counted on when every member trades round the clock', () => {
    const days = calendarDays(90, END)
    const s = aggregatePortfolio(['BTC', 'ETH', 'SOL'].map((ticker) => dated({ ticker, sector: 'Crypto', equityCurve: days.map(() => 100_000), equityDates: days })))
    expect(s.staleness).toMatchObject({ assessed: true, sessionCalendar: 'all-members' })
  })

  it('F2: members sharing too few dates give NO portfolio figures and say why — not +0.00%', () => {
    const aD = weekdays(40, END)
    const bD = weekdays(80, END).filter((_, i) => i % 2 === 1) // 40 dates, 20 shared with aD
    const s = aggregatePortfolio([
      dated({ ticker: 'AAA', equityCurve: aD.map(() => 100_000), equityDates: aD }),
      dated({ ticker: 'BBB', equityCurve: bD.map(() => 100_000), equityDates: bD }),
    ])
    expect(s.totalInstruments).toBe(2)
    expect(s.totalReturn).toBeNull()
    expect(s.annualizedReturn).toBeNull()
    expect(s.maxDrawdown).toBeNull()
    expect(s.initialCapital).toBeNull()
    expect(s.finalCapital).toBeNull()
    expect(s.bnhAvg).toBeNull()
    expect(s.alpha).toBeNull()
    expect(s.sharpeRatio).toBeNull()
    expect(s.annualisationBasis).toBeNull()
    expect(s.portfolioUnavailableReason).toMatch(/20 common dates/)
  })

  it('the win-rate interval is cluster-adjusted when trades share months and members co-move', () => {
    const wave = dates.map((_, k) => 100 * (1 + 0.01 * Math.sin(k)))
    const t = { date: '2026-10-05', ticker: 'AAA', sector: 'Technology', action: 'BUY' as const, entryPrice: 100, exitPrice: 120, shares: 10, value: 1000, regime: 'x', dipSignal: 'x', confidence: 50, pnlPct: 0.2, reason: 'x', exitReason: 'time_exit' as const, exitDate: '2026-11-01', netPnl: null }
    const trades = [t, { ...t, exitPrice: 90, pnlPct: -0.1 }, t, t]
    const a = dated({ ticker: 'AAA', equityCurve: dates.map(() => 100_000), equityDates: dates, bnhCurve: wave, closedTrades: trades.slice(0, 2) })
    const b = dated({ ticker: 'BBB', equityCurve: dates.map(() => 100_000), equityDates: dates, bnhCurve: wave.map((v) => v * 2), closedTrades: trades.slice(2) })
    const s = aggregatePortfolio([a, b])
    const ci = s.winRateInterval!
    expect(ci.n).toBe(4)
    expect(ci.rho!).toBeCloseTo(1, 9)
    expect(ci.nEff!).toBeLessThan(4)
    expect(ci.lo!).toBeLessThan(ci.iidLo)
  })
})
