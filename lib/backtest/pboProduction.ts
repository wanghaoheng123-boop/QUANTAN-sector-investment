/**
 * Q-172 — the pieces that turn the PRODUCTION rule into a PBO input: BUY bars
 * from the shipped resolver, net label returns at each holding period, calendar
 * blocks with purge and embargo, and a shuffled-returns null.
 *
 * What the resulting number is about: CHOOSING a holding period among 20, 40
 * and 60 bars. It says nothing about whether the BUY signal is any good.
 *
 * References
 *  - Bailey, Borwein, Lopez de Prado & Zhu (2017), "The Probability of Backtest
 *    Overfitting", J. Computational Finance 20(4), 39-69: CSCV.
 *  - Lopez de Prado (2018), "Advances in Financial Machine Learning", ch. 7:
 *    purging labels that overlap the test set, and the embargo after it.
 *  - Lo (2002), "The Statistics of Sharpe Ratios", FAJ 58(4), 36-52: a Sharpe
 *    ratio over q periods is sqrt(q) times the one-period ratio for IID returns.
 *  - Phipson & Smyth (2010), "Permutation P-values Should Never Be Zero",
 *    Stat. Appl. Genet. Mol. Biol. 9(1): the (b + 1) / (m + 1) estimate.
 */
import type { OhlcvRow } from './core'
import { WARMUP_BARS } from './benchmarkLabel'
import { netReturnAfterCosts } from './executionModel'
import { resolveBacktestSignal } from './signals'
import { precomputeSignalSeries } from './signalSeries'
import { enhancedSignalEnabled } from '@/lib/featureFlags'
import { tradingDayOrdinals } from '@/lib/quant/effectiveSampleSize'
import { pboFromBlockObservations, sharpeOf, type BlockObservationPboResult } from '@/lib/quant/pbo'

/** The holding periods compared when the engine default was chosen (registry row T-0009). */
export const PBO_HOLD_BARS = [20, 40, 60] as const
/** Entry is the close of the bar after the signal (benchmarkLabel). */
const ENTRY_LAG_BARS = 1
/** Signal bar to exit bar of the longest label. Applied to EVERY column, so all share the same entries. */
export const PBO_PURGE_BARS = ENTRY_LAG_BARS + Math.max(...PBO_HOLD_BARS)
/** House convention D5 (scripts/oos-walkforward.ts). */
export const PBO_EMBARGO_BARS = 5
/** A block must keep at least half of its bars after the purge and embargo. */
const MIN_KEPT_SHARE_PER_BLOCK = 0.5
/** Fewer labels than this and a block's return distribution is not described at all (convention, no source). */
const MIN_BUY_LABELS_PER_BLOCK = 30
/** 4 is the fewest blocks that give more than two splits; 16 is what BBLZ (2017) use. */
export const PBO_BLOCK_CANDIDATES = [4, 6, 8, 10, 12, 14, 16] as const
/** Conventional 5% level for every comparison with the null. */
const NULL_TAIL = 0.05

export interface PanelInstrument {
  ticker: string
  rows: OhlcvRow[]
}

const isoDay = (r: OhlcvRow): string => new Date(r.time * 1000).toISOString().slice(0, 10)

/**
 * Every bar from the end of warm-up on which the production rule says BUY. No
 * bar is dropped for lacking an exit; `labelNetReturn` and the purge do that.
 *
 * The arrays grow by one bar per step, so at each call they ARE the history
 * ending at that bar; the resolver neither keeps nor changes them.
 *
 * @throws when the research "enhanced" path is switched on: that is a different rule.
 */
export function productionBuyBars({ ticker, rows }: PanelInstrument): number[] {
  if (enhancedSignalEnabled()) {
    throw new Error('productionBuyBars needs the regime-only path: set QUANTAN_USE_ENHANCED_SIGNAL=0')
  }
  const allBars = rows.map(({ open, high, low, close }) => ({ open, high, low, close }))
  const series = precomputeSignalSeries(rows.map((r) => r.close), allBars)
  const closes: number[] = []
  const bars: typeof allBars = []
  const buys: number[] = []
  rows.forEach((r, i) => {
    closes.push(r.close)
    bars.push(allBars[i])
    if (i < WARMUP_BARS) return
    // The regime-only path reads neither volume bars nor sector gates.
    const sig = resolveBacktestSignal(ticker, isoDay(r), r.close, closes, bars, [], {}, undefined, series)
    if (sig.action === 'BUY') buys.push(i)
  })
  return buys
}

/**
 * Net return of entering at the close after signal bar `i` and holding `hold`
 * bars, with the benchmark's costs. Null when the exit is past the data (never
 * a shortened hold) or a price is unusable.
 */
export function labelNetReturn(rows: readonly OhlcvRow[], i: number, hold: number): number | null {
  const entry = rows[i + ENTRY_LAG_BARS]?.close
  const exit = rows[i + ENTRY_LAG_BARS + hold]?.close
  if (!Number.isFinite(entry) || !Number.isFinite(exit) || entry <= 0 || exit <= 0) return null
  return netReturnAfterCosts((exit - entry) / entry)
}

export interface BlockPlan {
  blocks: number
  /** Trading days the blocks were cut from, and how many each got (they differ by at most one). */
  axisDays: number
  axisDaysPerBlock: number[]
  /** `[instrument][bar]`: block index, or -1 during warm-up. */
  blockOfBar: number[][]
  /** `[instrument][bar]`: a label signalled here survives the purge and embargo. */
  keptBars: boolean[][]
}

/**
 * Cut the calendar into `blocks` contiguous runs of trading days and mark the
 * bars whose labels may be scored.
 *
 * The axis starts on the first date every instrument is past warm-up and is
 * shared by all of them. Cutting each instrument by its own bar index would put
 * a 7-day market's in-sample days inside another name's out-of-sample days.
 * Bars before the axis starts belong to the first block; a weekend bar belongs
 * to the block of the trading day before it (`tradingDayOrdinals`).
 *
 * A bar is kept when the bar `purgeBars` later is in the same block, so its
 * whole label window is, and when the bar `embargoBars` earlier is not in the
 * previous block. Both hold at every boundary, so they do not depend on which
 * blocks a split calls in-sample. NOT removed: the 200-bar SMA lookback behind a
 * signal still reads prices from the block before; purging is about labels.
 */
export function planBlocks(
  panel: readonly PanelInstrument[],
  blocks: number,
  { purgeBars = PBO_PURGE_BARS, embargoBars = PBO_EMBARGO_BARS } = {},
): BlockPlan {
  const days = panel.map(({ rows }) => rows.map(isoDay))
  const axisStart = days.map((d) => d[WARMUP_BARS]).reduce((a, b) => (a > b ? a : b))
  const ordinals = tradingDayOrdinals(days.flatMap((d) => d.slice(WARMUP_BARS)).filter((d) => d >= axisStart))
  const axisDays = Math.max(...ordinals.values()) + 1
  const blockOfOrdinal = (o: number) => Math.floor((o * blocks) / axisDays)

  const blockOfBar = days.map((ds) =>
    ds.map((d, i) => (i < WARMUP_BARS ? -1 : blockOfOrdinal(ordinals.get(d) ?? 0))))
  const keptBars = blockOfBar.map((bs) =>
    bs.map((b, i) => {
      if (b < 0 || bs[i + purgeBars] !== b) return false
      const before = bs[i - embargoBars]
      return before === b || before === -1
    }))
  const axisDaysPerBlock = new Array<number>(blocks).fill(0)
  for (const o of new Set(ordinals.values())) axisDaysPerBlock[blockOfOrdinal(o)]++
  return { blocks, axisDays, axisDaysPerBlock, blockOfBar, keptBars }
}

/**
 * `[block][holding period]` = net label returns of the kept BUY bars. A bar
 * with no label at some holding period is dropped from all of them, so every
 * column holds the same entries in the same order.
 */
export function labelsByBlock(
  panel: readonly PanelInstrument[],
  buyBars: readonly (readonly number[])[],
  plan: BlockPlan,
): number[][][] {
  const out = Array.from({ length: plan.blocks }, () => PBO_HOLD_BARS.map((): number[] => []))
  panel.forEach(({ rows }, k) => {
    for (const i of buyBars[k]) {
      if (!plan.keptBars[k][i]) continue
      const nets = PBO_HOLD_BARS.map((h) => labelNetReturn(rows, i, h))
      if (nets.some((x) => x === null)) continue
      nets.forEach((x, h) => out[plan.blockOfBar[k][i]][h].push(x as number))
    }
  })
  return out
}

/**
 * Per-trade Sharpe divided by sqrt(holding period) (Lo 2002). A per-trade
 * Sharpe grows with the holding period whenever prices drift up, so ranking
 * the raw ratio would pick the longest hold in every split by arithmetic.
 */
export function perBarSharpe(xs: readonly number[], hold: number): number {
  return sharpeOf(xs) / Math.sqrt(hold)
}

/** CSCV over the three holding periods. */
export function horizonPbo(labels: readonly (readonly (readonly number[])[])[]): BlockObservationPboResult {
  return pboFromBlockObservations(labels, (xs, n) => perBarSharpe(xs, PBO_HOLD_BARS[n]))
}

const round4 = (x: number) => Number(x.toFixed(4))

export interface PboCoverage {
  postWarmupBars: number
  keptBars: number
  keptShareOfPostWarmupBars: number
  /** Same count over every bar on file, warm-up included. */
  keptShareOfAllBars: number
  buySignals: number
  keptBuyLabels: number
  perBlock: { postWarmupBars: number; keptBars: number; keptBuyLabels: number }[]
}

export function coverageOf(
  panel: readonly PanelInstrument[],
  buyBars: readonly (readonly number[])[],
  plan: BlockPlan,
): PboCoverage {
  const perBlock = Array.from({ length: plan.blocks }, () => ({ postWarmupBars: 0, keptBars: 0, keptBuyLabels: 0 }))
  panel.forEach((_, k) => {
    plan.blockOfBar[k].forEach((b, i) => {
      if (b < 0) return
      perBlock[b].postWarmupBars++
      if (plan.keptBars[k][i]) perBlock[b].keptBars++
    })
  })
  labelsByBlock(panel, buyBars, plan).forEach((cols, b) => { perBlock[b].keptBuyLabels = cols[0].length })
  const sum = (f: (b: (typeof perBlock)[number]) => number) => perBlock.reduce((a, b) => a + f(b), 0)
  const postWarmupBars = sum((b) => b.postWarmupBars)
  const keptBars = sum((b) => b.keptBars)
  return {
    postWarmupBars,
    keptBars,
    keptShareOfPostWarmupBars: round4(keptBars / postWarmupBars),
    keptShareOfAllBars: round4(keptBars / panel.reduce((a, { rows }) => a + rows.length, 0)),
    buySignals: buyBars.reduce((a, b) => a + b.length, 0),
    keptBuyLabels: sum((b) => b.keptBuyLabels),
    perBlock,
  }
}

/**
 * The most blocks that still keep half of every block's bars and enough BUY
 * labels in each, or null when no candidate does. Looks at coverage and label
 * counts only: choosing it by the PBO it gives would be the thing PBO measures.
 */
export function chooseBlocks(
  panel: readonly PanelInstrument[],
  buyBars: readonly (readonly number[])[],
): number | null {
  const admissible = PBO_BLOCK_CANDIDATES.filter((s) =>
    coverageOf(panel, buyBars, planBlocks(panel, s)).perBlock.every(
      (b) => b.keptBars / b.postWarmupBars >= MIN_KEPT_SHARE_PER_BLOCK && b.keptBuyLabels >= MIN_BUY_LABELS_PER_BLOCK))
  return admissible.at(-1) ?? null
}

/** mulberry32: a small seeded uniform [0, 1) generator, so the null is reproducible. */
function seededUniform(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * `statistic` evaluated on `draws` copies of the panel whose trading days have
 * been put in random order.
 *
 * Each draw gives every date one random key and every instrument replays its
 * own daily moves (close over previous close, and the bar's shape around its
 * close) in key order, on its own dates. So each name keeps its exact return
 * distribution, names on one calendar keep their same-day correlation, and
 * whatever depended on the ORDER of days is gone. A name on another calendar
 * (BTC) or with fewer bars (CAT) drifts out of step with the rest.
 *
 * I3: the reordered prices exist only inside this call, for `statistic` to
 * read. Only its numbers come back; no price series is returned.
 */
export function permutationDistribution<T extends number | number[]>(
  panel: readonly PanelInstrument[],
  { draws, seed }: { draws: number; seed: number },
  statistic: (shuffled: readonly PanelInstrument[]) => T,
): T[] {
  const uniform = seededUniform(seed)
  const days = panel.map(({ rows }) => rows.map(isoDay))
  const allDays = [...new Set(days.flat())].sort()
  const out: T[] = []
  for (let d = 0; d < draws; d++) {
    const key = new Map(allDays.map((day) => [day, uniform()]))
    out.push(statistic(panel.map(({ ticker, rows }, k) => {
      const order = rows.map((_, i) => i).slice(1)
        .sort((a, b) => key.get(days[k][a])! - key.get(days[k][b])!)
      let close = rows[0].close
      return {
        ticker,
        rows: rows.map((row, i) => {
          if (i === 0) return { ...row }
          const src = rows[order[i - 1]]
          close *= src.close / rows[order[i - 1] - 1].close
          const scale = close / src.close
          return {
            time: row.time, close, open: src.open * scale, high: src.high * scale, low: src.low * scale, volume: src.volume,
          }
        }),
      }
    })))
  }
  return out
}

export interface NullSummary {
  draws: number
  mean: number
  p05: number
  p95: number
  /** Share of draws at exactly 0 and 1, the ends of the scale. */
  shareAtZero: number
  shareAtOne: number
  /** (b + 1) / (m + 1), Phipson & Smyth (2010). */
  shareAtOrBelowObserved: number
  shareAtOrAboveObserved: number
  /** Noise reaches PBO 0 in at most 5% of draws, so some low value could differ from noise. */
  lowValueCouldStandOut: boolean
  /** The same at PBO 1, the end that would say the choice was overfit. */
  highValueCouldStandOut: boolean
}

/** Where the observed PBO sits in the null, and which ends of the scale noise already occupies. */
export function summariseNull(nullPbos: readonly number[], observed: number): NullSummary {
  const m = nullPbos.length
  if (m === 0) throw new Error('[PBO] empty null distribution')
  const sorted = [...nullPbos].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.round(q * (m - 1))]
  const count = (f: (x: number) => boolean) => nullPbos.filter(f).length
  const shareAtZero = count((x) => x === 0) / m
  const shareAtOne = count((x) => x === 1) / m
  return {
    draws: m,
    mean: nullPbos.reduce((a, b) => a + b, 0) / m,
    p05: at(0.05),
    p95: at(0.95),
    shareAtZero,
    shareAtOne,
    shareAtOrBelowObserved: (count((x) => x <= observed) + 1) / (m + 1),
    shareAtOrAboveObserved: (count((x) => x >= observed) + 1) / (m + 1),
    lowValueCouldStandOut: shareAtZero <= NULL_TAIL,
    highValueCouldStandOut: shareAtOne <= NULL_TAIL,
  }
}

export type PboVerdict = 'INCONCLUSIVE' | 'LOWER THAN NOISE' | 'HIGHER THAN NOISE'

/**
 * The reading of one PBO computed at several block counts. The number of blocks
 * has no right value, so an answer that depends on it is not an answer: the
 * same 5% tail must be reached at every one.
 */
export function pboVerdict(byBlockCount: readonly NullSummary[]): PboVerdict {
  if (byBlockCount.length === 0) return 'INCONCLUSIVE'
  if (byBlockCount.every((s) => s.shareAtOrBelowObserved <= NULL_TAIL)) return 'LOWER THAN NOISE'
  if (byBlockCount.every((s) => s.shareAtOrAboveObserved <= NULL_TAIL)) return 'HIGHER THAN NOISE'
  return 'INCONCLUSIVE'
}
