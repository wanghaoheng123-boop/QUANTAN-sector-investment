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
// ── position market value by date (same reconstruction as ex1), then the Q-143 construction ──
const pvBy: Map<string, number>[] = []
for (const { r, rows } of res) {
  const m = new Map<string, number>()
  const idx = new Map(rows.map((row, i) => [d(row.time), i]))
  for (const t of r.closedTrades) {
    const s = idx.get(t.date)!, xe = idx.get(t.exitDate!)!
    const e = t.exitReason === 'end_of_data' ? rows.length - 1 : xe - 1
    for (let i = s; i <= e; i++) {
      if (i === s) m.set(d(rows[i].time), t.shares * t.entryPrice)
      else if (i < e || t.exitReason === 'end_of_data') m.set(d(rows[i].time), t.shares * rows[i].close)
    }
  }
  pvBy.push(m)
}
const Pd: number[] = win.map(dt => pvBy.reduce((a, m) => a + (m.get(dt) ?? 0), 0))
const Wd = Pd.map((p, i) => p / E[i])
const D: number[] = rs.map((x, i) => x - Wd[i] * rfD)
const DB = rb.map(x => x - rfD)
const T = rs.map((_, i) => Wd[i] * (rb[i] - rfD))  // timing-matched: basket held at the strategy's own exposure
const acK = (x: number[], k: number) => { const { m, sd } = st(x); let c = 0; for (let i = k; i < x.length; i++) c += (x[i] - m) * (x[i - k] - m); return c / ((x.length - 1) * sd * sd) }
const eta = (x: number[], q: number, K: number) => { let s2 = 0; for (let k = 1; k <= K; k++) s2 += (q - k) * acK(x, k); return q / Math.sqrt(q + 2 * s2) }
const sr1 = (x: number[]) => { const { m, sd } = st(x); return m / sd }
const meanW = Wd.reduce((a, b) => a + b, 0) / Wd.length
console.log('DATE-ALIGNED mean W', meanW.toFixed(4))
for (const [nm, x] of [['strategy D', D], ['basket D', DB], ['timing-matched D', T]] as const) {
  console.log(nm, 'iid SR', (sr1(x) * Math.sqrt(252)).toFixed(3), 'Lo K=1', (sr1(x) * eta(x, 252, 1)).toFixed(3), 'K=10', (sr1(x) * eta(x, 252, 10)).toFixed(3), 'ac1', acK(x, 1).toFixed(3))
}
{ const a = st(D), b = st(DB); let c = 0; for (let i = 0; i < D.length; i++) c += (D[i] - a.m) * (DB[i] - b.m); const rho = c / ((D.length - 1) * a.sd * b.sd)
  const sa = sr1(D) * Math.sqrt(252), sb = sr1(DB) * Math.sqrt(252), Ty = D.length / 252
  // Jobson-Korkie (1981) with Memmel (2003) correction, annual units
  const v = (2 - 2 * rho + 0.5 * (sa * sa + sb * sb - 2 * rho * rho * sa * sb)) / Ty
  console.log('corr', rho.toFixed(3), 'SR diff', (sa - sb).toFixed(3), 'SE (JK-Memmel)', Math.sqrt(v).toFixed(3), 'z', ((sa - sb) / Math.sqrt(v)).toFixed(2)) }
let gS = 1, gT = 1; for (let i = 0; i < D.length; i++) { gS *= 1 + rs[i]; gT *= 1 + Wd[i] * rb[i] }
console.log('total return (idle cash 0): strategy', (gS - 1).toFixed(4), 'timing-matched basket', (gT - 1).toFixed(4), 'constant-exposure basket', (Bk.at(-1)! / Bk[0] - 1) * meanW)
