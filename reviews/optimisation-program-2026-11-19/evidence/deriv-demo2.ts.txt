import { greeks, blackScholesPrice, impliedVolatility } from '../render/lib/options/greeks'
import { computeGex } from '../render/lib/options/gex'

const f = (x: number, d = 4) => (Number.isFinite(x) ? x.toFixed(d) : String(x))

// ── F. GEX "flip": cumulative-by-strike crossing (code) vs zero-gamma level (gamma re-evaluated at S')
console.log('=== F. GEX flip: code (cumulative over strikes) vs zero-gamma spot level ===')
const T = 10 / 365, r = 0.04
function chain(spot: number, oi: (k: number, side: 'call' | 'put') => number, iv = 0.30) {
  const strikes: number[] = []
  for (let k = 70; k <= 130; k += 2.5) strikes.push(k)
  const mk = (k: number, side: 'call' | 'put') => {
    const g = greeks(spot, k, T, r, iv, side)
    return { contractSymbol: `${side}${k}`, strike: k, lastPrice: 1, change: 0, volume: 0, openInterest: oi(k, side), bid: 1, ask: 1.1, contractSize: 'REGULAR', expiration: new Date(), lastTradeDate: new Date(), impliedVolatility: iv, inTheMoney: false, ...g }
  }
  return { calls: strikes.map(k => mk(k, 'call')), puts: strikes.map(k => mk(k, 'put')) }
}
function zeroGammaLevel(oi: (k: number, side: 'call' | 'put') => number) {
  // dealer net gamma (same sign convention as computeGex) re-evaluated at hypothetical spot S'
  const net = (s: number) => {
    const { calls, puts } = chain(s, oi)
    let g = 0
    for (const c of calls) g += c.openInterest * c.gamma
    for (const p of puts) g -= p.openInterest * p.gamma
    return g * 100 * s * s * 0.01
  }
  const out: number[] = []
  let prev = net(70)
  for (let s = 70.25; s <= 130; s += 0.25) { const v = net(s); if ((prev < 0 && v > 0) || (prev > 0 && v < 0)) out.push(+s.toFixed(2)); prev = v }
  return { levels: out, atSpot: net(100) }
}
const scenarios: [string, (k: number, side: 'call' | 'put') => number][] = [
  ['A: puts below, calls above (textbook)', (k, s) => s === 'put' ? (k < 100 ? 1000 * Math.exp(-((k - 92) ** 2) / 50) : 50) : (k > 100 ? 1000 * Math.exp(-((k - 108) ** 2) / 50) : 50)],
  ['B: A + far-OTM put wing (k<=80, OI 3000)', (k, s) => (s === 'put' && k <= 80 ? 3000 : 0) + (s === 'put' ? (k < 100 ? 1000 * Math.exp(-((k - 92) ** 2) / 50) : 50) : (k > 100 ? 1000 * Math.exp(-((k - 108) ** 2) / 50) : 50))],
  ['C: heavy put OI near spot', (k, s) => s === 'put' ? 1500 * Math.exp(-((k - 98) ** 2) / 30) : 800 * Math.exp(-((k - 105) ** 2) / 80)],
]
for (const [name, oi] of scenarios) {
  const { calls, puts } = chain(100, oi)
  const g = computeGex(calls as never, puts as never, 100)
  const z = zeroGammaLevel(oi)
  console.log(`${name}\n   code flipPoints=${JSON.stringify(g.flipPoints.map(x => +x.toFixed(2)))} totalGex=${(g.totalGex / 1e6).toFixed(2)}M ` +
    `| zero-gamma level(s)=${JSON.stringify(z.levels)} netGammaAtSpot=${(z.atSpot / 1e6).toFixed(2)}M`)
}

// ── G. Greeks vs finite differences + put-call parity (q>0)
console.log('\n=== G. Greeks vs finite differences / parity (S=100,K=105,T=0.25,r=0.04,sig=0.3,q=0.02) ===')
{
  const S = 100, K = 105, T = 0.25, r = 0.04, s = 0.3, q = 0.02, h = 1e-3
  for (const ty of ['call', 'put'] as const) {
    const g = greeks(S, K, T, r, s, ty, q)
    const P = (S_: number, T_: number, r_: number, s_: number) => blackScholesPrice(S_, K, T_, r_, s_, ty, q)
    const fdDelta = (P(S + h, T, r, s) - P(S - h, T, r, s)) / (2 * h)
    const fdGamma = (P(S + h, T, r, s) - 2 * P(S, T, r, s) + P(S - h, T, r, s)) / (h * h)
    const fdThetaDay = (P(S, T - 1 / 365, r, s) - P(S, T, r, s))  // value change over one calendar day
    const fdVegaPt = (P(S, T, r, s + 0.01) - P(S, T, r, s - 0.01)) / 2
    const fdRhoPt = (P(S, T, r + 0.01, s) - P(S, T, r - 0.01, s)) / 2
    console.log(`${ty}: delta ${f(g.delta, 5)} vs FD ${f(fdDelta, 5)} | gamma ${f(g.gamma, 5)} vs ${f(fdGamma, 5)} | theta/day ${f(g.theta, 5)} vs ${f(fdThetaDay, 5)} | vega/pt ${f(g.vega, 5)} vs ${f(fdVegaPt, 5)} | rho/pt ${f(g.rho, 5)} vs ${f(fdRhoPt, 5)}`)
  }
  const c = blackScholesPrice(S, K, T, r, s, 'call', q), p = blackScholesPrice(S, K, T, r, s, 'put', q)
  console.log('parity residual C-P-(S e^-qT - K e^-rT) =', (c - p - (S * Math.exp(-q * T) - K * Math.exp(-r * T))).toExponential(2))
}

// ── H. IV solver round trip (LATENT — no production consumer)
console.log('\n=== H. IV round-trip |sigma_hat - sigma| (vol points) and failures; S=100, r=0.04, q=0 ===')
const sigTrue = [0.15, 0.3, 0.8]
const exps = [1 / 365, 7 / 365, 30 / 365, 365 / 365]
const ks = [60, 80, 95, 100, 105, 120, 150]
for (const sT of sigTrue) {
  for (const Tx of exps) {
    const row: string[] = []
    for (const k of ks) {
      for (const ty of ['call', 'put'] as const) {
        const px = blackScholesPrice(100, k, Tx, 0.04, sT, ty)
        const rounded = Math.round(px * 100) / 100 // market quotes are in cents
        if (rounded < 0.01) { row.push(`${ty[0]}${k}:<1c`); continue }
        const iv = impliedVolatility(rounded, 100, k, Tx, 0.04, ty)
        row.push(`${ty[0]}${k}:${iv == null ? 'NULL' : f((iv - sT) * 100, 1)}`)
      }
    }
    console.log(`sig=${sT} T=${f(Tx * 365, 0)}d ${row.join(' ')}`)
  }
}
// unrounded check (pure solver accuracy)
let worst = 0, nulls = 0, n = 0
for (const sT of sigTrue) for (const Tx of exps) for (const k of ks) for (const ty of ['call', 'put'] as const) {
  const px = blackScholesPrice(100, k, Tx, 0.04, sT, ty); if (px < 0.05) continue
  n++; const iv = impliedVolatility(px, 100, k, Tx, 0.04, ty)
  if (iv == null) nulls++; else worst = Math.max(worst, Math.abs(iv - sT))
}
console.log(`unrounded, price>=0.05: n=${n} nulls=${nulls} worst |err|=${f(worst * 100, 3)} vol pts`)
