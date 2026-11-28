/**
 * Diagnostic (read-only): replicate app/api/backtest/route.ts runBacktest on the
 * committed fixtures and decompose the portfolio figures.
 * Usage (from render/): QUANTAN_USE_ENHANCED_SIGNAL=1|0 PRICE_SCALE=1|1000 npx tsx --tsconfig tsconfig.json <this>
 */
import { SECTORS } from '@/lib/sectors'
import { loadStockHistory, loadBtcHistory, availableTickers } from '@/lib/backtest/dataLoader'
import { backtestInstrument, aggregatePortfolio } from '@/lib/backtest/engine'
import { netCashPnl } from '@/lib/backtest/core'
import type { OhlcvRow, BacktestResult } from '@/lib/backtest/core'
import { BACKTEST_WARMUP_BARS } from '@/lib/backtest/strategyConstants'
import { isUntradeable } from '@/lib/backtest/resultFlags'
import { writeFileSync } from 'fs'

const SCALE = Number(process.env.PRICE_SCALE ?? '1')
const MODE = process.env.QUANTAN_USE_ENHANCED_SIGNAL === '0' ? 'regime-only' : 'enhanced'
const RF = 0.045 // BACKTEST_RFR_ANNUAL fallback (lib/quant/constants) — what the engine subtracts
const C = 0.0011

function scaleRows(rows: OhlcvRow[]): OhlcvRow[] {
  if (SCALE === 1) return rows
  return rows.map(r => ({ ...r, open: r.open / SCALE, high: r.high / SCALE, low: r.low / SCALE, close: r.close / SCALE, ...(r.dividend ? { dividend: r.dividend / SCALE } : {}) }))
}

const rowsBy: Record<string, OhlcvRow[]> = {}
const results: BacktestResult[] = []
const available = new Set(availableTickers().map(t => t.toUpperCase()))
for (const sector of SECTORS) {
  for (const ticker of sector.topHoldings) {
    if (!available.has(ticker.toUpperCase())) { console.log('MISSING', ticker); continue }
    const rows = scaleRows(loadStockHistory(ticker))
    rowsBy[ticker] = rows
    if (rows.length >= 100) results.push(backtestInstrument(ticker, sector.name, rows))
  }
}
const btc = scaleRows(loadBtcHistory())
rowsBy['BTC'] = btc
if (btc.length >= 100) results.push(backtestInstrument('BTC', 'Crypto', btc))
const pf = aggregatePortfolio(results)

const d = (t: number) => new Date(t * 1000).toISOString().slice(0, 10)
console.log(`MODE=${MODE} SCALE=${SCALE}`)
console.log('portfolio', JSON.stringify({
  totalReturn: pf.totalReturn, ann: pf.annualizedReturn, bnhAvg: pf.bnhAvg, excess: pf.alpha,
  sharpe: pf.sharpeRatio, sortino: pf.sortinoRatio, maxDD: pf.maxDrawdown, winRate: pf.winRate,
  trades: pf.totalTrades, nInstr: pf.totalInstruments, untradeable: pf.untradeableTickers, excluded: pf.excludedTickers,
  mar: pf.maxDrawdown > 0 ? pf.annualizedReturn / pf.maxDrawdown : null,
}))

const combinable = results.filter(r => r.equityCurve.length > 30 && !isUntradeable(r))
// windows
for (const r of [combinable[0]]) {
  const rows = rowsBy[r.ticker]
  console.log('window', r.ticker, d(rows[0].time), '->', d(rows[rows.length - 1].time), 'traded from', d(rows[BACKTEST_WARMUP_BARS].time), 'bars', rows.length, 'curveLen', r.equityCurve.length)
}

// ── per-instrument exposure reconstruction ──
// equityCurve[k] (k>=1) is iteration i = WARMUP + k - 1 (one push per iteration), plus a terminal push if open at end.
interface Exp { ticker: string; w: number[]; posVal: number[]; eq: number[] }
const exps: Exp[] = []
const tradeRows: { ticker: string; entryIdx: number; exitIdx: number; entryDate: string; exitDate: string; value: number; frac: number; net: number; netRet: number; reason: string | null; holdBars: number; sigma: number; adv: number; entryPrice: number; exitPrice: number; shares: number; kEntry: number; kExit: number; L: number }[] = []
for (const r of combinable) {
  const rows = rowsBy[r.ticker]
  const idxByDate = new Map(rows.map((row, i) => [d(row.time), i]))
  const L = r.equityCurve.length
  const posVal = new Array(L).fill(0)
  for (const t of r.closedTrades) {
    const s = idxByDate.get(t.date)!         // signal bar; fill at s+1 open
    const xe = idxByDate.get(t.exitDate!)!   // exit FILL bar
    const e = t.exitReason === 'end_of_data' ? rows.length - 1 : xe - 1 // iteration at which exit was triggered
    for (let i = s; i <= e; i++) {
      const k = i - BACKTEST_WARMUP_BARS + 1
      if (k < 1 || k >= L) continue
      if (i === s) posVal[k] = t.shares * t.entryPrice
      else if (i < e || t.exitReason === 'end_of_data') posVal[k] = t.shares * rows[Math.min(i, rows.length - 1)].close
    }
    // 20-bar realised daily vol and 20-bar ADV ($) at the signal bar — inputs to the square-root law
    const rets: number[] = []
    let dv = 0
    for (let j = Math.max(1, s - 19); j <= s; j++) { rets.push(Math.log(rows[j].close / rows[j - 1].close)); dv += rows[j].volume * rows[j].close }
    const m = rets.reduce((a, b) => a + b, 0) / rets.length
    const sigma = Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / (rets.length - 1))
    const capAtEntry = r.equityCurve[Math.max(0, s - BACKTEST_WARMUP_BARS)] // approx equity before entry
    const net = netCashPnl(t)
    tradeRows.push({ ticker: r.ticker, entryIdx: s + 1, exitIdx: xe, entryDate: d(rows[s + 1].time), exitDate: t.exitDate!, value: t.value, frac: t.value / capAtEntry, net, netRet: net / (t.shares * t.entryPrice * (1 + C)), reason: t.exitReason, holdBars: xe - (s + 1), sigma, adv: dv / rets.length, entryPrice: t.entryPrice, exitPrice: t.exitPrice, shares: t.shares, kEntry: s - BACKTEST_WARMUP_BARS + 1, kExit: t.exitReason === 'end_of_data' ? L - 1 : e - BACKTEST_WARMUP_BARS + 1, L })
  }
  const w = r.equityCurve.map((e, k) => posVal[k] / e)
  exps.push({ ticker: r.ticker, w, posVal, eq: r.equityCurve })
}

// combined, end-aligned like aggregatePortfolio
const minLen = Math.min(...combinable.map(r => r.equityCurve.length))
const E: number[] = new Array(minLen).fill(0), P: number[] = new Array(minLen).fill(0)
const B: number[] = new Array(minLen).fill(0)
for (const x of exps) {
  const off = x.eq.length - minLen
  for (let k = 0; k < minLen; k++) { E[k] += x.eq[off + k]; P[k] += x.posVal[off + k] }
}
for (const r of combinable) {
  const c = r.bnhCurve!; const off = c.length - minLen
  for (let k = 0; k < minLen; k++) B[k] += 100_000 * c[off + k] / c[off]
}
const W = E.map((e, k) => P[k] / e)
const meanW = W.reduce((a, b) => a + b, 0) / W.length
const maxW = Math.max(...W)
const inMkt = W.filter(w => w > 0).length / W.length
console.log('exposure', JSON.stringify({ meanGrossExposure: meanW, maxGrossExposure: maxW, fracDaysAnyPosition: inMkt, minLen }))
const perInstTIM = exps.map(x => x.w.filter(w => w > 0).length / x.w.length)
console.log('per-instrument time-in-market mean', perInstTIM.reduce((a, b) => a + b, 0) / perInstTIM.length)
const fracs = tradeRows.map(t => t.frac).sort((a, b) => a - b)
console.log('entry allocation fraction of instrument equity: min/med/max', fracs[0]?.toFixed(3), fracs[Math.floor(fracs.length / 2)]?.toFixed(3), fracs.at(-1)?.toFixed(3))

// ── Sharpe constructions (Q-143) ──
const annDays = 252
const rfD = RF / annDays
const r: number[] = [], ex: number[] = [], wPrev: number[] = []
for (let k = 1; k < minLen; k++) { const rt = (E[k] - E[k - 1]) / E[k - 1]; r.push(rt); wPrev.push(W[k - 1]); ex.push(rt - W[k - 1] * rfD) }
const stats = (x: number[]) => { const n = x.length; const m = x.reduce((a, b) => a + b, 0) / n; const v = x.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1); return { m, sd: Math.sqrt(v), n } }
const sr = (x: number[], hurdle = 0) => { const s = stats(x); return ((s.m - hurdle) / s.sd) * Math.sqrt(annDays) }
const ac = (x: number[], lag: number) => { const s = stats(x); let num = 0; for (let i = lag; i < x.length; i++) num += (x[i] - s.m) * (x[i - lag] - s.m); return num / ((x.length - 1) * s.sd * s.sd) }
// Lo (2002) eq. 13: SR(q) = SR(1) * q / sqrt(q + 2 * sum_{k=1}^{q-1} (q-k) rho_k)
const loFactor = (x: number[], q: number) => { let s = 0; for (let k = 1; k < q; k++) s += (q - k) * ac(x, k); return q / Math.sqrt(q + 2 * s) }
console.log('Sharpe current (r - rf, cash@0):', sr(r, rfD).toFixed(3))
console.log('Sharpe excess, cash accrues rf (r - w*rf):', sr(ex).toFixed(3))
// invested-capital Sharpe: days with W_{t-1}>0, return on risky sleeve
const sleeve: number[] = []
for (let k = 1; k < minLen; k++) if (P[k - 1] > 0) { sleeve.push(((E[k] - E[k - 1]) / P[k - 1]) - rfD) }
console.log('Sharpe on invested sleeve (days in market, excess of rf):', sr(sleeve).toFixed(3), 'n days', sleeve.length)
console.log('autocorr ex lag1..5', [1, 2, 3, 4, 5].map(l => ac(ex, l).toFixed(3)).join(','), 'Lo factor q=252 approx via q=20 rho', loFactor(ex, 20).toFixed(3))
// B&H comparator Sharpe (excess) and constant-exposure comparator at meanW
const rb: number[] = []; for (let k = 1; k < minLen; k++) rb.push((B[k] - B[k - 1]) / B[k - 1])
console.log('B&H EW (no rebal) total', (B[minLen - 1] / B[0] - 1).toFixed(4), 'excess Sharpe', sr(rb, rfD).toFixed(3))
const cmix = rb.map(x => meanW * x + (1 - meanW) * rfD)
const cmixEx = rb.map(x => meanW * (x - rfD))
let eqc = 1, eqc0 = 1; for (let i = 0; i < rb.length; i++) { eqc *= 1 + cmix[i]; eqc0 *= 1 + meanW * rb[i] }
console.log('Exposure-matched comparator (meanW in EW basket, rest cash): total@cash0', (eqc0 - 1).toFixed(4), 'total@rf', (eqc - 1).toFixed(4), 'excess Sharpe', sr(cmixEx).toFixed(3))
let stratRf = 1; for (let i = 0; i < r.length; i++) stratRf *= 1 + r[i] + (1 - wPrev[i]) * rfD
console.log('Strategy total with cash@rf', (stratRf - 1).toFixed(4), 'vs cash@0', (E[minLen - 1] / E[0] - 1).toFixed(4))
// MAR on excess
const yrs = (minLen - 1) / annDays
const annEx = (stratRf ** (1 / yrs) - 1) - RF
console.log('years', yrs.toFixed(2), 'ann return cash@0', ((E[minLen - 1] / E[0]) ** (1 / yrs) - 1).toFixed(4), 'ann excess over rf (cash@rf)', annEx.toFixed(4))

// ── win-rate decomposition ──
const n = tradeRows.length, wins = tradeRows.filter(t => t.net > 0).length
const p = wins / n, z = 1.96
const wil = [(p + z * z / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / (1 + z * z / n), (p + z * z / (2 * n) + z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / (1 + z * z / n)]
const reasons: Record<string, number> = {}; for (const t of tradeRows) reasons[t.reason ?? 'null'] = (reasons[t.reason ?? 'null'] ?? 0) + 1
const eod = tradeRows.filter(t => t.reason === 'end_of_data')
console.log('trades', n, 'wins', wins, 'WR', p.toFixed(3), 'Wilson95', wil.map(x => x.toFixed(3)).join('-'), 'exitReasons', JSON.stringify(reasons), 'EOD wins', eod.filter(t => t.net > 0).length)
const byMonth: Record<string, number> = {}; for (const t of tradeRows) { const m = t.entryDate.slice(0, 7); byMonth[m] = (byMonth[m] ?? 0) + 1 }
const months = Object.entries(byMonth).sort((a, b) => b[1] - a[1])
console.log('distinct entry months', months.length, 'top', JSON.stringify(months.slice(0, 8)))
const byDate: Record<string, number> = {}; for (const t of tradeRows) byDate[t.entryDate] = (byDate[t.entryDate] ?? 0) + 1
console.log('distinct entry dates', Object.keys(byDate).length)
const winsByMonth: Record<string, [number, number]> = {}; for (const t of tradeRows) { const m = t.entryDate.slice(0, 7); winsByMonth[m] ??= [0, 0]; winsByMonth[m][1]++; if (t.net > 0) winsByMonth[m][0]++ }
console.log('wins/trades by entry month', JSON.stringify(Object.entries(winsByMonth).sort()))
const netRets = tradeRows.map(t => t.netRet).sort((a, b) => a - b)
console.log('net trade return mean/median', (netRets.reduce((a, b) => a + b, 0) / n).toFixed(4), netRets[Math.floor(n / 2)].toFixed(4), 'sum net $', tradeRows.reduce((a, t) => a + t.net, 0).toFixed(0))
const dollarW = tradeRows.filter(t => t.net > 0).reduce((a, t) => a + t.value, 0) / tradeRows.reduce((a, t) => a + t.value, 0)
console.log('notional-weighted WR', dollarW.toFixed(3))
// base rate: same instruments, same window, EVERY bar as entry, T+1 open fill, 60-bar time exit at open, 22bps
let br = 0, bn = 0
const sameDate = { w: 0, n: 0 }
const entryDates = new Set(tradeRows.map(t => t.entryDate))
for (const res of combinable) {
  const rows = rowsBy[res.ticker]
  for (let s = BACKTEST_WARMUP_BARS; s + 1 + 60 < rows.length; s++) {
    const en = rows[s + 1].open, xo = rows[s + 1 + 60].open
    const win = xo * (1 - C) - en * (1 + C) > 0
    bn++; if (win) br++
    if (entryDates.has(d(rows[s + 1].time))) { sameDate.n++; if (win) sameDate.w++ }
  }
}
console.log('base rate WR (every bar, 60-bar hold, net 22bps)', (br / bn).toFixed(3), 'n', bn, '| all-55-names on the strategy entry dates', (sameDate.w / sameDate.n).toFixed(3), 'n', sameDate.n)

// ── whole-unit rounding ──
for (const res of results) {
  if (res.unaffordableEntries > 0) console.log('unaffordable', res.ticker, res.unaffordableEntries, 'trades', res.totalTrades)
}
const resid = tradeRows.map(t => (t.frac * 1) - t.value / (t.value + 0))
void resid

// ── comparator stats, Lo (2002) annualisation, capacity ──
const mdd = (x: number[]) => { let pk = x[0], m = 0; for (const v of x) { if (v > pk) pk = v; m = Math.max(m, (pk - v) / pk) } return m }
const bAnn = (B[minLen - 1] / B[0]) ** (1 / yrs) - 1
const rbx = rb.map(x => x - rfD)
console.log('basket maxDD', mdd(B).toFixed(4), 'ann', bAnn.toFixed(4), 'MAR', (bAnn / mdd(B)).toFixed(3), 'excess-MAR', ((bAnn - RF) / mdd(B)).toFixed(3), 'ac1 basket', ac(rb, 1).toFixed(3))
// Lo (2002) eq. (13)-(14): eta(q) = q / sqrt(q + 2*sum_{k=1}^{q-1}(q-k)rho_k); rho truncated at K lags
const eta = (x: number[], q: number, K: number) => { let s2 = 0; for (let k = 1; k <= Math.min(K, q - 1); k++) s2 += (q - k) * ac(x, k); return q / Math.sqrt(q + 2 * s2) }
const sr1 = (x: number[]) => { const s = stats(x); return s.m / s.sd }
for (const K of [1, 5, 10]) console.log(`Lo-adjusted annual Sharpe K=${K}: strategy excess`, (sr1(ex) * eta(ex, 252, K)).toFixed(3), 'basket excess', (sr1(rbx) * eta(rbx, 252, K)).toFixed(3), '(iid sqrt252:', (sr1(ex) * Math.sqrt(252)).toFixed(3), (sr1(rbx) * Math.sqrt(252)).toFixed(3), ')')
// correlation strategy-excess vs basket-excess (for Sharpe-difference SE)
{ const a = stats(ex), b = stats(rbx); let c = 0; for (let i = 0; i < ex.length; i++) c += (ex[i] - a.m) * (rbx[i] - b.m); console.log('corr(strategy ex, basket ex)', (c / ((ex.length - 1) * a.sd * b.sd)).toFixed(3)) }
// Capacity: per-instrument sleeve = AUM/N; impact per side = Y*sigma_d*sqrt(Q/ADV$) on top of the flat 11 bps
const base = E[0]
for (const Y of [0.5, 1.0]) {
  const line: string[] = []
  let halfAt: number | null = null
  const sr0 = sr(ex)
  for (const aum of [base, 1e7, 1e8, 1e9, 5e9, 1e10, 3e10, 1e11]) {
    const sc = aum / base
    const cost = new Array(minLen).fill(0)
    let maxPart = 0
    for (const t of tradeRows) {
      const off = t.L - minLen
      const qIn = sc * t.shares * t.entryPrice, qOut = sc * t.shares * t.exitPrice
      const partIn = qIn / t.adv; maxPart = Math.max(maxPart, partIn)
      const ci = qIn * Y * t.sigma * Math.sqrt(partIn), co = qOut * Y * t.sigma * Math.sqrt(qOut / t.adv)
      const ki = t.kEntry - off, ko = t.kExit - off
      if (ki >= 1 && ki < minLen) cost[ki] += ci / sc
      if (ko >= 1 && ko < minLen) cost[ko] += co / sc
    }
    let cum = 0; const E2 = E.map((v, k) => { cum += cost[k]; return v - cum })
    const ex2: number[] = []
    for (let k = 1; k < minLen; k++) ex2.push((E2[k] - E2[k - 1]) / E2[k - 1] - W[k - 1] * rfD)
    const s2 = sr(ex2)
    if (halfAt == null && s2 <= sr0 / 2) halfAt = aum
    line.push(`$${(aum / 1e6).toFixed(1)}m: SR ${s2.toFixed(2)} ret ${(E2[minLen - 1] / E2[0] - 1).toFixed(4)} maxPart ${(maxPart * 100).toFixed(2)}%ADV`)
  }
  console.log(`capacity Y=${Y}`, line.join(' | '), 'halves at', halfAt)
}

writeFileSync(`${process.cwd()}/../diag-exec/trades_${MODE}_s${SCALE}.json`, JSON.stringify(tradeRows, null, 1))
writeFileSync(`${process.cwd()}/../diag-exec/series_${MODE}_s${SCALE}.json`, JSON.stringify({ E, P, B, W }))
