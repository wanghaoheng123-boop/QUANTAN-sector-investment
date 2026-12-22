// (1) net base rate with the engine's own per-side cost; (2) WR by fixed-per-zone confidence; (3) date-axis alignment of equity curves
process.env.QUANTAN_USE_ENHANCED_SIGNAL = '0'
import { SECTORS } from '@/lib/sectors'
import { loadStockHistory, availableTickers } from '@/lib/backtest/dataLoader'
import { backtestInstrument, BACKTEST_WARMUP_BARS, TX_COST_PCT_PER_SIDE, netCashPnl } from '@/lib/backtest/core'
import { ENGINE_MAX_HOLD_DAYS } from '@/lib/backtest/strategyConstants'
const avail = new Set(availableTickers().map(t => t.toUpperCase()))
const c = TX_COST_PCT_PER_SIDE, H = ENGINE_MAX_HOLD_DAYS + 1
let n = 0, wNet = 0
const byConf = new Map<number, { n: number; w: number; sumPct: number }>()
const dateSets: string[] = []
for (const s of SECTORS) for (const t of s.topHoldings) {
  if (!avail.has(t.toUpperCase())) continue
  const rows = loadStockHistory(t); if (rows.length < 100) continue
  for (let i = BACKTEST_WARMUP_BARS; i + 1 + H < rows.length; i++) {
    const e = rows[i + 1].open, x = rows[i + 1 + H].open
    if (e > 0 && x > 0) { n++; if (x * (1 - c) - e * (1 + c) > 0) wNet++ }
  }
  dateSets.push(rows.slice(-1000).map(r => r.time).join(','))
  const r = backtestInstrument(t, s.name, rows)
  for (const tr of r.closedTrades) {
    const k = tr.confidence; const b = byConf.get(k) ?? { n: 0, w: 0, sumPct: 0 }
    b.n++; if (netCashPnl(tr) > 0) b.w++; b.sumPct += tr.pnlPct ?? 0; byConf.set(k, b)
  }
}
console.log('costPerSide', c, 'netBaseRate_H61', +(wNet / n * 100).toFixed(2), 'n', n)
console.log('WR by confidence:', JSON.stringify([...byConf.entries()].sort((a,b)=>a[0]-b[0]).map(([k,v]) => ({ conf: k, n: v.n, netWR: +(v.w/v.n*100).toFixed(1), avgPnlPct: +(v.sumPct/v.n).toFixed(2) }))))
console.log('distinct last-1000-bar timestamp sets across equities:', new Set(dateSets).size, 'of', dateSets.length)
