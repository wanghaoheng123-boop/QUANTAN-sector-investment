/** Diagnostic: rebuild the combine by DATE instead of array position (production path, flag forced off). */
import { SECTORS } from '@/lib/sectors'
import { loadStockHistory, availableTickers } from '@/lib/backtest/dataLoader'
import { backtestInstrument, aggregatePortfolio } from '@/lib/backtest/engine'
import { BACKTEST_WARMUP_BARS } from '@/lib/backtest/strategyConstants'
import type { BacktestResult, OhlcvRow } from '@/lib/backtest/core'
process.env.QUANTAN_USE_ENHANCED_SIGNAL = '0'
const d = (t: number) => new Date(t * 1000).toISOString().slice(0, 10)
const RF = 0.045, rfD = RF / 252
const av = new Set(availableTickers().map(t => t.toUpperCase()))
const res: { r: BacktestResult; rows: OhlcvRow[] }[] = []
for (const s of SECTORS) for (const t of s.topHoldings) { if (!av.has(t.toUpperCase())) continue; const rows = loadStockHistory(t); res.push({ r: backtestInstrument(t, s.name, rows), rows }) }
const lens: Record<number, number> = {}
for (const { r } of res) lens[r.equityCurve.length] = (lens[r.equityCurve.length] ?? 0) + 1
console.log('curve length histogram', JSON.stringify(lens))
const pf = aggregatePortfolio(res.map(x => x.r))
console.log('engine sharpe', pf.sharpeRatio?.toFixed(3), 'ret', pf.totalReturn.toFixed(4), 'bnh', pf.bnhAvg.toFixed(4))
// date of each curve index: k>=1 -> bar WARMUP+k-1, except a terminal end_of_data point -> last bar
const eqBy: Map<string, number>[] = [], bnBy: Map<string, number>[] = []
const allDates = new Set<string>()
for (const { r, rows } of res) {
  const m = new Map<string, number>(), b = new Map<string, number>()
  const flatLen = rows.length - BACKTEST_WARMUP_BARS
  for (let k = 1; k < r.equityCurve.length; k++) {
    const bar = k < flatLen ? BACKTEST_WARMUP_BARS + k - 1 : rows.length - 1
    m.set(d(rows[bar].time), r.equityCurve[k]); b.set(d(rows[bar].time), r.bnhCurve![k]); allDates.add(d(rows[bar].time))
  }
  eqBy.push(m); bnBy.push(b)
}
const dates = [...allDates].sort()
// common window: from the latest first date to the earliest last date
const starts = eqBy.map(m => [...m.keys()].sort()[0]), ends = eqBy.map(m => [...m.keys()].sort().at(-1)!)
const s0 = starts.sort().at(-1)!, e0 = ends.sort()[0]
const win = dates.filter(x => x >= s0 && x <= e0)
console.log('date window', s0, '->', e0, 'n', win.length, 'last dates distinct:', JSON.stringify([...new Set(ends)]))
const E: number[] = [], Bk: number[] = []
const lastE = eqBy.map(() => NaN), lastB = bnBy.map(() => NaN), b0: number[] = []
for (const dt of win) {
  let se = 0, sb = 0
  eqBy.forEach((m, i) => { if (m.has(dt)) lastE[i] = m.get(dt)!; if (bnBy[i].has(dt)) lastB[i] = bnBy[i].get(dt)!; if (b0[i] == null) b0[i] = lastB[i]; se += lastE[i]; sb += 100000 * lastB[i] / b0[i] })
  E.push(se); Bk.push(sb)
}
const ret = (x: number[]) => x.slice(1).map((v, i) => v / x[i] - 1)
const st = (x: number[]) => { const n = x.length, m = x.reduce((a, b) => a + b, 0) / n; const sd = Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)); return { m, sd } }
const ac1 = (x: number[]) => { const { m, sd } = st(x); let c = 0; for (let i = 1; i < x.length; i++) c += (x[i] - m) * (x[i - 1] - m); return c / ((x.length - 1) * sd * sd) }
const rs = ret(E), rb = ret(Bk)
const S = (x: number[], h: number) => { const { m, sd } = st(x); return (m - h) / sd * Math.sqrt(252) }
console.log('DATE-ALIGNED: ac1 strategy', ac1(rs).toFixed(3), 'ac1 basket', ac1(rb).toFixed(3))
console.log('DATE-ALIGNED: Sharpe current construction (r - rf)', S(rs, rfD).toFixed(3), '| strategy r/sd*sqrt252 (≈ excess construction, W small)', S(rs, 0).toFixed(3), '| basket excess Sharpe', S(rb, rfD).toFixed(3))
console.log('DATE-ALIGNED: strategy total', (E.at(-1)! / E[0] - 1).toFixed(4), 'basket total', (Bk.at(-1)! / Bk[0] - 1).toFixed(4))
