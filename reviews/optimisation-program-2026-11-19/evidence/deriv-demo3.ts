import { greeks, blackScholesPrice, impliedVolatility } from '../render/lib/options/greeks'
const f = (x: number, d = 4) => (Number.isFinite(x) ? x.toFixed(d) : String(x))
// Which unrounded cases fail, and why?
for (const sT of [0.15, 0.3, 0.8]) for (const Tx of [1 / 365, 7 / 365, 30 / 365, 1]) for (const k of [60, 80, 95, 100, 105, 120, 150]) for (const ty of ['call', 'put'] as const) {
  const px = blackScholesPrice(100, k, Tx, 0.04, sT, ty); if (px < 0.05) continue
  const iv = impliedVolatility(px, 100, k, Tx, 0.04, ty)
  if (iv == null || Math.abs(iv - sT) > 0.005) {
    const vegaPt = greeks(100, k, Tx, 0.04, sT, ty).vega
    console.log(`sig=${sT} T=${f(Tx * 365, 0)}d ${ty} K=${k} price=${f(px, 4)} vega/pt=${f(vegaPt, 6)} -> iv=${iv == null ? 'null' : f(iv, 4)} price@iv=${iv == null ? '' : f(blackScholesPrice(100, k, Tx, 0.04, iv, ty), 5)}`)
  }
}
// American put early-exercise: price at intrinsic (K-S) for deep ITM put, European BS floor is K e^{-rT} - S
console.log('\nAmerican deep-ITM put quoted at intrinsic: S=100 K=130 T=30d r=0.04 price=30.00 ->',
  impliedVolatility(30.00, 100, 130, 30 / 365, 0.04, 'put'), '(European floor', f(130 * Math.exp(-0.04 * 30 / 365) - 100, 4), ')')
