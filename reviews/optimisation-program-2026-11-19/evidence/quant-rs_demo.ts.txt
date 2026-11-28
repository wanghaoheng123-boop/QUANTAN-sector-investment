import { computeResearchScore } from '@/lib/quant/researchScore'
const allNull = computeResearchScore({ trailingPE: null, forwardPE: null, debtToEquity: null, returnOnEquity: null, profitMargin: null, rsi14: null, trendScore: null, pctB: null, excessVsSpy60d: null, bandPosition: null })
console.log('ALL INPUTS NULL -> total', allNull.total, allNull.pillars.map(p => `${p.name}=${p.score} [${p.detail}]`))
// ETF-like: no fundamentals, no bands, technicals present
const etf = computeResearchScore({ trailingPE: null, forwardPE: null, debtToEquity: null, returnOnEquity: null, profitMargin: null, rsi14: 55, trendScore: 1, pctB: 0.6, excessVsSpy60d: 0.02, bandPosition: null })
console.log('ETF-like (3 of 5 pillars imputed) -> total', etf.total.toFixed(1), etf.pillars.map(p => `${p.name}=${p.score.toFixed(0)}`))
// negative P/E (loss maker) treated as unavailable/neutral
const loss = computeResearchScore({ trailingPE: -5, forwardPE: -8, debtToEquity: null, returnOnEquity: null, profitMargin: null, rsi14: null, trendScore: null, pctB: null, excessVsSpy60d: null, bandPosition: null })
console.log('negative P/E ->', loss.pillars[0])
