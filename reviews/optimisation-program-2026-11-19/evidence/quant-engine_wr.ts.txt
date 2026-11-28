// Engine WR on /backtest vs the unconditional 61-bar base rate on the same names/window.
process.env.QUANTAN_USE_ENHANCED_SIGNAL = '0'
import { SECTORS } from '@/lib/sectors'
import { loadStockHistory, availableTickers, loadBtcHistory } from '@/lib/backtest/dataLoader'
import { backtestInstrument, BACKTEST_WARMUP_BARS } from '@/lib/backtest/core'
import { aggregatePortfolio } from '@/lib/backtest/engine'
import { ENGINE_MAX_HOLD_DAYS } from '@/lib/backtest/strategyConstants'
const avail = new Set(availableTickers().map(t => t.toUpperCase()))
const results: ReturnType<typeof backtestInstrument>[] = []
let baseN = 0, baseW = 0
const H = ENGINE_MAX_HOLD_DAYS + 1
for (const s of SECTORS) for (const t of s.topHoldings) {
  if (!avail.has(t.toUpperCase())) continue
  const rows = loadStockHistory(t)
  if (rows.length < 100) continue
  results.push(backtestInstrument(t, s.name, rows))
  // base rate: enter next open after every post-warmup bar, exit open H bars later (gross)
  for (let i = BACKTEST_WARMUP_BARS; i + 1 + H < rows.length; i++) {
    const e = rows[i + 1].open, x = rows[i + 1 + H].open
    if (e > 0 && x > 0) { baseN++; if (x > e) baseW++ }
  }
}
const btc = loadBtcHistory(); if (btc.length >= 100) results.push(backtestInstrument('BTC', 'Crypto', btc))
const p = aggregatePortfolio(results)
const n = p.totalTrades, w = p.winRate
const z = 1.96, den = 1 + z*z/n, c = (w + z*z/(2*n))/den, h = z*Math.sqrt(w*(1-w)/n + z*z/(4*n*n))/den
console.log(JSON.stringify({ engineWinRate: +(w*100).toFixed(2), totalTrades: n, wilson95_iid: [+((c-h)*100).toFixed(2), +((c+h)*100).toFixed(2)],
  unconditionalBaseRate_gross_H61_open2open: +(baseW/baseN*100).toFixed(2), baseN, sharpe: p.sharpeRatio, maxDD: p.maxDrawdown, excess: p.alpha, instruments: p.totalInstruments, untradeable: p.untradeableTickers, excluded: p.excludedTickers }))
// clustering of entries by calendar month
const months = new Map<string, number>()
for (const r of results) for (const t of r.closedTrades) { const d = (t as any).entryDate ?? (t as any).date; if (d) months.set(String(d).slice(0,7), (months.get(String(d).slice(0,7)) ?? 0) + 1) }
const top = [...months.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5)
console.log('entries by month (top5):', JSON.stringify(top), 'months with entries:', months.size)
const zero = results.filter(r => r.totalTrades === 0)
const counts = results.map(r => r.totalTrades).sort((a,b)=>a-b)
console.log('instruments with 0 trades:', zero.length, 'their winRate field:', [...new Set(zero.map(r => r.winRate))], 'trades/instrument median:', counts[Math.floor(counts.length/2)], 'max:', counts[counts.length-1])
// net base rate (same cost model) for apples-to-apples
