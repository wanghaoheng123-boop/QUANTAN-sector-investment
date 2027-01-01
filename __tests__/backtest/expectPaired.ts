import { expect } from 'vitest'

export type Paired = {
  sharpeRatio?: number | null
  comparatorSharpe?: number | null
  sharpeDiff?: number | null
  sharpeDiffSE?: number | null
  sharpeDiffZ?: number | null
  avgGrossExposure?: number | null
}
/** The four things the owner's decision pairs with every corrected Sharpe. */
export function expectPaired(x: Paired, where: string): void {
  for (const k of ['comparatorSharpe', 'sharpeDiff', 'sharpeDiffSE', 'sharpeDiffZ', 'avgGrossExposure'] as const) {
    const v = x[k]
    expect(typeof v === 'number' && Number.isFinite(v), `${where}: ${k} = ${String(v)}`).toBe(true)
  }
}
