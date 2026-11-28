// Diagnostic demo for diag-risk. Read-only: imports lib code from the render copy.
import { runAllScenarios, CANNED_SCENARIOS, type PositionStub } from '../render/lib/scenarios/engine'
import { computeVaR, kupiecPOFTest, backtestVaR } from '../render/lib/portfolio/var'
import { herfindahlIndex, diversificationRatio, correlationMatrix } from '../render/lib/portfolio/diversification'
import { runAllStressTests } from '../render/lib/portfolio/stressTest'
import { readFileSync } from 'fs'

// Seeded PRNG (mulberry32) so the demo is deterministic.
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }
const r = rng(42)
const gauss = () => { const u = Math.max(1e-12, r()), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) }

console.log('=== 1. /risk/scenarios at HEAD (page DEMO_POSITIONS) ===')
const DEMO: PositionStub[] = [
  { ticker: 'SPY', shares: 100, price: 500, delta: 100, vega: -2000 },
  { ticker: 'AAPL', shares: 50, price: 200, delta: 50, vega: 500 },
]
for (const res of runAllScenarios(DEMO)) {
  const s = CANNED_SCENARIOS.find(x => x.id === res.scenarioId)!
  const terms = DEMO.map(p => ({ t: p.ticker, dS: (p.delta ?? p.shares) * p.price * s.spotPct, vega: (p.vega ?? 0) * s.volPct, rho: (p.rho ?? 0) * s.rateBps / 1e4 }))
  console.log(res.label.padEnd(12), 'pnl', res.portfolioPnl.toFixed(0), 'pct', (res.portfolioPnlPct * 100).toFixed(2) + '%', 'delta', res.greeks.delta, 'vega', res.greeks.vega, '| terms', JSON.stringify(terms))
}
console.log('nav<=0 case ->', runAllScenarios([{ ticker: 'X', shares: -10, price: 100 }])[0].portfolioPnlPct, '(short-only book: pnl', runAllScenarios([{ ticker: 'X', shares: -10, price: 100 }])[1].portfolioPnl, ')')

console.log('\n=== 2. computeVaR tail count on short histories ===')
for (const n of [30, 60, 99, 100, 252]) {
  const x = Array.from({ length: n }, () => 0.012 * gauss())
  const s = [...x].sort((a, b) => a - b)
  const v = computeVaR(x, 0.99, 1)!
  const v10 = computeVaR(x, 0.99, 10)!
  const idx = Math.floor(0.01 * n)
  console.log(`n=${n}: varIdx=${idx} (99% VaR = order stat #${idx + 1} from worst), tail obs in CVaR=${idx + 1}, VaR=${v.historicalVaR.toFixed(5)} worst=${(-s[0]).toFixed(5)} CVaR=${v.historicalCVaR.toFixed(5)} CVaR==VaR? ${v.historicalCVaR === v.historicalVaR}; 10d VaR/1d = ${(v10.historicalVaR / v.historicalVaR).toFixed(4)}`)
}
const allUp = Array.from({ length: 60 }, (_, i) => 0.001 + 0.0001 * i)
console.log('all-positive series: VaR99 =', computeVaR(allUp, 0.99, 1)!.historicalVaR, '(clamped to 0 by Math.max)')

console.log('\n=== 3. Kupiec POF degenerate handling and power ===')
const lrTrue = (x: number, N: number, p: number) => { const ph = x / N; const l0 = (N - x) * Math.log(1 - p) + x * Math.log(p); const l1 = (N - x) * (ph < 1 ? Math.log(1 - ph) : 0) + (x > 0 ? x * Math.log(ph) : 0); return -2 * (l0 - l1) }
for (const [x, N] of [[0, 250], [0, 1000], [1000, 1000], [250, 250]]) {
  const k = kupiecPOFTest(x, N, 0.99)
  console.log(`x=${x} N=${N}: code lr=${k.lr} reject=${k.reject}; correct LR=${lrTrue(x, N, 0.01).toFixed(3)} reject=${lrTrue(x, N, 0.01) > 3.8415}`)
}
// Acceptance region at N=250, p=0.01 under the code's rule
const N = 250
const accept: number[] = []
for (let x = 0; x <= 20; x++) if (!kupiecPOFTest(x, N, 0.99).reject) accept.push(x)
console.log('code non-reject region at N=250, 99%:', accept.join(','))
const lgamma = (z: number): number => { const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7]; if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z); z -= 1; let a = c[0]; const t = z + g + 0.5; for (let i = 1; i < g + 2; i++) a += c[i] / (z + i); return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a) }
const binom = (x: number, n: number, p: number) => Math.exp(lgamma(n + 1) - lgamma(x + 1) - lgamma(n - x + 1) + x * Math.log(p) + (n - x) * Math.log(1 - p))
for (const pt of [0.01, 0.015, 0.02, 0.03]) {
  let pAcc = 0; for (const x of accept) pAcc += binom(x, N, pt)
  console.log(`true breach rate ${pt}: P(code rejects) = ${(1 - pAcc).toFixed(3)}`)
}
const bt = backtestVaR(Array.from({ length: 100 }, () => 0.01 * gauss()), 0.99, 252)
console.log('backtestVaR, 100 obs < lookback 252:', JSON.stringify({ total: bt.total, heuristicPass: bt.heuristicPass, reject: bt.kupiec.reject }))
const bt2 = backtestVaR(Array.from({ length: 300 }, () => 0.01 * gauss()), 0.99, 20)
console.log('backtestVaR, lookback 20 (<30, every window null):', JSON.stringify({ breaches: bt2.breaches, total: bt2.total, heuristicPass: bt2.heuristicPass, reject: bt2.kupiec.reject }))

console.log('\n=== 4. diversification ===')
console.log('HHI {a:.25,b:.25} ->', JSON.stringify(herfindahlIndex({ a: 0.25, b: 0.25 })))
console.log('HHI {} ->', JSON.stringify(herfindahlIndex({})))
console.log('HHI {a:.5,b:-.5,c:.5} (shorts dropped) ->', JSON.stringify(herfindahlIndex({ a: 0.5, b: -0.5, c: 0.5 })))
// Perfectly correlated A and B, B has shorter history -> DR must be 1.
const base = Array.from({ length: 200 }, () => 0.01 * gauss())
const A = base, B = base.slice(-60).map(v => v * 2)
console.log('DR, B = 2*A on the SAME last 60 days (true DR = 1):', JSON.stringify(diversificationRatio({ A, B }, { A: 0.5, B: 0.5 }, 60)))
console.log('DR, same but equal lengths (true DR = 1):', JSON.stringify(diversificationRatio({ A: A.slice(-60), B }, { A: 0.5, B: 0.5 }, 60)))
const cm = correlationMatrix({ A: A.slice(-60), C: Array(60).fill(0.001) }, 60)
console.log('corr with a zero-variance series reported as:', cm.matrix[0][1], 'avgPairwise', cm.avgPairwiseCorr)

console.log('\n=== 5. stressTest on the data the platform holds ===')
const hist: Record<string, { date: string; return: number }[]> = {}
for (const t of ['AAPL', 'XOM']) {
  const c = JSON.parse(readFileSync(`../render/scripts/backtestData/${t}.json`, 'utf-8')).candles as { time: number; close: number }[]
  hist[t] = c.slice(1).map((k, i) => ({ date: new Date(k.time * 1000).toISOString().slice(0, 10), return: k.close / c[i].close - 1 }))
  console.log(t, 'first date', hist[t][0].date)
}
for (const res of runAllStressTests({ AAPL: 0.5, XOM: 0.5 }, hist, 1_000_000)) {
  console.log(res.scenario.id.padEnd(14), 'return', (res.portfolioReturn * 100).toFixed(2) + '%', 'estLoss', res.estimatedLoss.toFixed(0), 'maxDD', (res.maxDrawdown * 100).toFixed(2) + '%', 'warnings', res.warnings.length)
}
// Index-alignment: drop one day from XOM inside the 2022 window and compare.
const xomGap = hist.XOM.filter(d => d.date !== '2022-03-08')
const a1 = runAllStressTests({ AAPL: 0.5, XOM: 0.5 }, hist, 1e6).find(x => x.scenario.id === 'rateShock2022')!
const a2 = runAllStressTests({ AAPL: 0.5, XOM: 0.5 }, { AAPL: hist.AAPL, XOM: xomGap }, 1e6).find(x => x.scenario.id === 'rateShock2022')!
console.log('rateShock2022 full data maxDD', (a1.maxDrawdown * 100).toFixed(3) + '%', '| XOM missing 2022-03-08 maxDD', (a2.maxDrawdown * 100).toFixed(3) + '%', 'warnings', a2.warnings.length)
