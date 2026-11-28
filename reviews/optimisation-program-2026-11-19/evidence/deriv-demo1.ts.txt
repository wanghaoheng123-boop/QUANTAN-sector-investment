import { greeks, blackScholesPrice } from '../render/lib/options/greeks'
import { unusualFlow, flowSentiment } from '../render/lib/options/flow'
import { putCallRatio } from '../render/lib/options/sentiment'

const YEAR_MS = 365 * 24 * 3600 * 1000
const f = (x: number, d = 4) => (Number.isFinite(x) ? x.toFixed(d) : String(x))

// A. Time-to-expiry: Yahoo expiration = 00:00 UTC of expiry date; real exercise cutoff 16:00 ET.
console.log('=== A. T convention (expiry Fri 2026-11-20; Yahoo stamp 00:00Z; true close 21:00Z in EST) ===')
const yahooExp = Date.UTC(2026, 10, 20, 0, 0)
const trueExp = Date.UTC(2026, 10, 20, 21, 0)
const S = 200, K = 200, sig = 0.30, r = 0.04
const cases: [string, number][] = [
  ['Mon 15:00Z (10:00 ET)', Date.UTC(2026, 10, 16, 15, 0)],
  ['Wed 15:00Z', Date.UTC(2026, 10, 18, 15, 0)],
  ['Thu 15:00Z', Date.UTC(2026, 10, 19, 15, 0)],
  ['Thu 20:30Z (15:30 ET)', Date.UTC(2026, 10, 19, 20, 30)],
  ['Thu 23:30Z (18:30 ET, after close)', Date.UTC(2026, 10, 19, 23, 30)],
  ['Fri 15:00Z (expiry day, 10:00 ET)', Date.UTC(2026, 10, 20, 15, 0)],
]
for (const [label, now] of cases) {
  const Tc = (yahooExp - now) / YEAR_MS, Tt = (trueExp - now) / YEAR_MS
  const MIN = 1 / (365 * 24)
  const gc = Tc > 0 ? greeks(S, K, Tc, r, sig, 'call') : null
  const gt = greeks(S, K, Tt, r, sig, 'call')
  console.log(`${label.padEnd(36)} T_code=${f(Tc * 365 * 24, 1)}h T_true=${f(Tt * 365 * 24, 1)}h ` +
    `blockIsTradable=${Tc > MIN} gammaRatio=${gc ? f(gc.gamma / gt.gamma, 2) : 'n/a'} thetaRatio=${gc ? f(gc.theta / gt.theta, 2) : 'n/a'} ` +
    `delta(K=205) code=${gc ? f(greeks(S, 205, Tc, r, sig, 'call').delta, 3) : 'n/a'} true=${f(greeks(S, 205, Tt, r, sig, 'call').delta, 3)}`)
}

// B. Missing / clamped IV -> sigma=0 -> greeks all zero
console.log('\n=== B. IV=0 (missing or >5.0 clamp) ===')
console.log('deep ITM call S=200 K=150 T=7d sigma=0:', JSON.stringify(greeks(200, 150, 7 / 365, 0.04, 0, 'call')))
console.log('deep ITM put  S=200 K=250 T=7d sigma=0:', JSON.stringify(greeks(200, 250, 7 / 365, 0.04, 0, 'put')))
console.log('same call with sigma=0.30 delta:', f(greeks(200, 150, 7 / 365, 0.04, 0.30, 'call').delta, 4))

// C. Flow classifier bias
console.log('\n=== C. near-ask (>=0.98*ask) share under uniform last in [bid,ask] ===')
for (const [bid, ask] of [[1.00, 1.10], [2.40, 2.50], [0.05, 0.10], [10.0, 10.4]]) {
  let near = 0; const N = 10000
  for (let i = 0; i < N; i++) { const last = bid + (ask - bid) * (i + 0.5) / N; if (last >= 0.98 * ask) near++ }
  console.log(`bid=${bid} ask=${ask}: near-ask=${(100 * near / N).toFixed(1)}%  => calls labelled BEARISH ${(100 - 100 * near / N).toFixed(1)}%, puts labelled BULLISH ${(100 - 100 * near / N).toFixed(1)}%`)
}
const mk = (sym: string, strike: number, last: number, bid: number, ask: number, vol: number, oi: number) => ({ contractSymbol: sym, strike, lastPrice: last, change: 0, volume: vol, openInterest: oi, bid, ask, contractSize: 'REGULAR', expiration: new Date(), lastTradeDate: new Date(), impliedVolatility: 0.3, inTheMoney: false })
const items = unusualFlow([mk('C1', 210, 1.05, 1.0, 1.1, 2000, 100)] as never, [mk('P1', 190, 1.05, 1.0, 1.1, 2000, 100)] as never)
console.log('mid-filled call+put, equal size:', items.map(i => `${i.side}:${i.sentiment}`).join(', '), '-> aggregate', flowSentiment(items))
const items2 = unusualFlow([mk('C1', 210, 1.05, 1.0, 1.1, 3000, 100)] as never, [mk('P1', 190, 1.05, 1.0, 1.1, 1000, 100)] as never)
console.log('mid-filled, calls 3000 / puts 1000 (call-heavy day):', items2.map(i => `${i.side}:${i.sentiment}`).join(', '), '-> aggregate', flowSentiment(items2))
const items3 = unusualFlow([mk('C1', 210, 1.05, 1.0, 1.1, 3000, 0)] as never, [] as never)
console.log('mid-filled call, OI=0, vol 3000:', JSON.stringify(items3.map(i => ({ s: i.sentiment, ratio: i.volumeToOI }))), '-> aggregate', flowSentiment(items3))

// D. P/C sentinel
console.log('\n=== D. P/C sentinel ===')
console.log(JSON.stringify(putCallRatio([mk('C', 100, 1, 1, 1.1, 0, 10)] as never, [mk('P', 100, 1, 1, 1.1, 5, 10)] as never)))

// E. Rate sensitivity
console.log('\n=== E. r=5.25% vs r=3.75% (ATM, S=K=200, sigma=0.30) ===')
for (const days of [7, 30, 90, 365, 730]) {
  const T = days / 365
  const a = greeks(200, 200, T, 0.0525, 0.3, 'call'), b = greeks(200, 200, T, 0.0375, 0.3, 'call')
  const pa = greeks(200, 200, T, 0.0525, 0.3, 'put'), pb = greeks(200, 200, T, 0.0375, 0.3, 'put')
  console.log(`${String(days).padStart(4)}d dCallDelta=${f(a.delta - b.delta, 4)} dPutDelta=${f(pa.delta - pb.delta, 4)} dCallTheta/day=$${f(a.theta - b.theta, 4)} (theta ${f(b.theta, 3)}) dCallPrice=$${f(blackScholesPrice(200, 200, T, 0.0525, 0.3, 'call') - blackScholesPrice(200, 200, T, 0.0375, 0.3, 'call'), 3)}`)
}
