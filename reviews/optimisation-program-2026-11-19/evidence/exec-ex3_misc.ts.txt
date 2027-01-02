import { SECTORS } from '@/lib/sectors'
import { loadStockHistory, availableTickers } from '@/lib/backtest/dataLoader'
import { backtestInstrument } from '@/lib/backtest/engine'
import { BACKTEST_WARMUP_BARS } from '@/lib/backtest/strategyConstants'
process.env.QUANTAN_USE_ENHANCED_SIGNAL = '0'
const av = new Set(availableTickers().map(t => t.toUpperCase()))
let maxDd = 0, maxT = '', zeroVol = 0, bars = 0, gapStats: number[] = [], worstTrade = 0, maxPrice = 0, maxPriceT = ''
const exc: { t: string; ex: number; bnh: number; ret: number; tim: number }[] = []
for (const s of SECTORS) for (const t of s.topHoldings) {
  if (!av.has(t.toUpperCase())) continue
  const rows = loadStockHistory(t)
  const r = backtestInstrument(t, s.name, rows)
  if (r.maxDrawdown > maxDd) { maxDd = r.maxDrawdown; maxT = t }
  for (let i = BACKTEST_WARMUP_BARS; i < rows.length; i++) { bars++; if (!(rows[i].volume > 0)) zeroVol++; if (rows[i].close > maxPrice) { maxPrice = rows[i].close; maxPriceT = t } }
  for (const tr of r.closedTrades) { worstTrade = Math.min(worstTrade, tr.pnlPct ?? 0); gapStats.push(Math.abs(tr.entryPrice / rows[rows.findIndex(x => new Date(x.time*1000).toISOString().slice(0,10) === tr.date)].close - 1)) }
  exc.push({ t, ex: r.excessReturn, bnh: r.bnhReturn, ret: r.totalReturn, tim: 0 })
}
gapStats.sort((a, b) => a - b)
console.log('max per-instrument equity DD', maxDd.toFixed(4), maxT, '| breaker cap 0.25')
console.log('worst trade pnlPct', worstTrade.toFixed(4), '=> worst sleeve hit at 15% sizing', (worstTrade * 0.15).toFixed(4))
console.log('zero-volume bars in traded window', zeroVol, 'of', bars, '| max close', maxPrice.toFixed(0), maxPriceT)
console.log('entry gap |nextOpen/signalClose-1| median/p90/max', gapStats[Math.floor(gapStats.length / 2)].toFixed(4), gapStats[Math.floor(gapStats.length * 0.9)].toFixed(4), gapStats.at(-1)!.toFixed(4))
const neg = exc.filter(x => x.ex < 0).length
console.log('per-instrument excessReturn < 0:', neg, 'of', exc.length, '| mean excess', (exc.reduce((a, b) => a + b.ex, 0) / exc.length).toFixed(3))
