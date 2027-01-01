/**
 * HOLD-HORIZON DECISION EXPERIMENT — H=60 vs the incumbent H=20 engine
 * default (2026-07-16, owner-delegated decision; follows the Q-076 finding
 * that the purged IS grid selects labelMatched_H60, and C7's rotation
 * walk-forward preferring H=60).
 *
 * PRE-REGISTERED DECISION RULE (D3-style, fixed before running):
 *   Adopt H=60 as the engine default IFF the H60 portfolio beats the H20
 *   portfolio on Sharpe OR MAR in >= 3 of the 4 purged OOS segments
 *   (2023, 2024, 2025, 2026H1). Otherwise H=20 stays.
 *
 * Design
 *  - Engine: runPortfolioBacktest, production signal path
 *    (QUANTAN_USE_ENHANCED_SIGNAL=0), default structure (10 slots, 20% cap).
 *  - Configs: time-only exits (label-matched family) H=20 vs H=60; H=40
 *    reported as context only (NOT part of the decision rule).
 *  - Per segment Y: OOS = [Jan 1 Y, Dec 31 Y] (2026: through data end) with a
 *    220-bar warmup prefix feeding indicators only — the engine cannot enter
 *    before its warmup, so the first possible entry is at the segment start.
 *    No IS selection happens here: both configs are FIXED candidates, so the
 *    purge/embargo requirements of a selection protocol do not apply; the
 *    segments are pure evaluation windows.
 *  - Metrics per segment: total return, Sharpe, maxDD, MAR, trades, WR.
 *  - The label pipeline (benchmarkLabel, LABEL_HOLD_DAYS=20) and the D1 gate
 *    are NOT touched by this experiment or by the decision — the published
 *    label WR stays on its own 20d horizon either way.
 *
 * Usage: npm run experiment:hold-horizon
 * Output: workspace/optimization-runs/hold-horizon-decision.json
 *
 * Q-143 / EX-5 RE-RUN (2026-12-05). The Sharpe leg of the 2026-07-16 decision
 * was the idle-cash hurdle (mean(r) − rf)/sd(r) on a mostly-cash ledger: it
 * rises with exposure whatever the positions do, and H60 held more in every
 * segment. The engine now reports the excess Sharpe on invested capital. This
 * script no longer overwrites the decision record: the 2026-07-16 fields are
 * preserved VERBATIM and the re-run is written beside them under
 * `q143ReRun`, with, per segment and hold: the legacy hurdle Sharpe
 * (recomputed here from the engine's own daily returns with the engine's old
 * formula), the excess Sharpe and its comparator, MAR, and the average
 * invested share (position value / equity — `avgExposureProxy` is a position
 * COUNT and is kept as context only). The pre-registered rule is evaluated
 * under both constructions and on MAR alone; a "flip" means the rule fails
 * under the new construction on the current fixtures.
 */

process.env.QUANTAN_USE_ENHANCED_SIGNAL = '0'

import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

import { runPortfolioBacktest, DEFAULT_PORTFOLIO_CONFIG } from '../../lib/backtest/portfolioBacktest'
import type { PortfolioBacktestResult } from '../../lib/backtest/portfolioBacktest'
import { LABEL_MATCHED_EXIT_CONFIG } from '../../lib/backtest/exitRules'
import { tradingDaysPerYear } from '../../lib/backtest/core'
import { getRiskFreeRateSync } from '../../lib/quant/riskFreeRate'
import type { OhlcvRow } from '../../lib/backtest/dataLoader'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const dataDir = join(__dirname, '..', 'backtestData')
const outDir = join(process.cwd(), 'workspace', 'optimization-runs')

const ENGINE_WARMUP_BARS = 220
const SEGMENT_YEARS = ['2023', '2024', '2025', '2026'] as const
const DECISION_HOLDS = [20, 60] as const
const CONTEXT_HOLDS = [40] as const

function loadAllInstruments(): {
  instrumentData: Record<string, OhlcvRow[]>
  sectorMap: Record<string, string>
} {
  if (!existsSync(dataDir)) {
    console.error('No backtestData directory. Run scripts/fetchBacktestData.mjs first.')
    process.exit(1)
  }
  const instrumentData: Record<string, OhlcvRow[]> = {}
  const sectorMap: Record<string, string> = {}
  for (const f of readdirSync(dataDir).filter((x) => x.endsWith('.json'))) {
    const data = JSON.parse(readFileSync(join(dataDir, f), 'utf-8')) as {
      sector?: string
      candles?: Array<Omit<OhlcvRow, 'volume'> & { volume?: number }>
    }
    const ticker = f.replace('.json', '')
    const rows = (data.candles ?? [])
      .filter(
        (c) =>
          Number.isFinite(c.time) &&
          Number.isFinite(c.open) &&
          Number.isFinite(c.high) &&
          Number.isFinite(c.low) &&
          Number.isFinite(c.close),
      )
      .map((c) => ({
        ...c,
        volume: typeof c.volume === 'number' && Number.isFinite(c.volume) ? c.volume : 0,
      }))
    if (rows.length >= 252) {
      instrumentData[ticker] = rows
      sectorMap[ticker] = data.sector ?? 'Unknown'
    }
  }
  return { instrumentData, sectorMap }
}

/** Segment window [Jan 1 Y, Jan 1 Y+1) with a 220-bar warmup prefix. */
function sliceSegment(rows: OhlcvRow[], year: string): OhlcvRow[] {
  const startTs = Date.UTC(Number(year), 0, 1) / 1000
  const endTs = Date.UTC(Number(year) + 1, 0, 1) / 1000
  const startIdx = rows.findIndex((r) => r.time >= startTs)
  if (startIdx < 0) return []
  let endIdx = rows.length
  for (let i = startIdx; i < rows.length; i++) {
    if (rows[i].time >= endTs) {
      endIdx = i
      break
    }
  }
  return rows.slice(Math.max(0, startIdx - ENGINE_WARMUP_BARS), endIdx)
}

interface SegMetrics {
  totalReturnPct: number
  /** Legacy construction: (mean(r) − rf)/sd(r)·√q on the mostly-cash ledger (the 2026-07-16 Sharpe). */
  sharpeLegacyHurdle: number | null
  /** Q-143 construction: excess return on invested capital, headline min(iid, Lo). */
  sharpeExcess: number | null
  /** The engine's comparator on the same construction (equal-weight price-only B&H, w = 1). */
  comparatorSharpe: number | null
  sharpeDiffZ: number | null
  maxDrawdownPct: number
  mar: number | null
  trades: number
  winRatePct: number
  /** Mean over marks of position value / equity — the capital actually at risk. */
  avgGrossExposurePct: number | null
  /** Mean number of open positions — a COUNT, kept as context (it was named "exposure"). */
  avgExposureProxy: number
}

const r3 = (x: number | null | undefined): number | null => (x != null && Number.isFinite(x) ? Number(x.toFixed(3)) : null)

/**
 * The engine's Sharpe formula before Q-143, reproduced exactly: rf from the
 * same accessor, periodicity 365 when any instrument is crypto (EX-6), the
 * `dailyReturns.length > 30` and `sd > 0` gates.
 */
function legacyHurdleSharpe(r: PortfolioBacktestResult, tickers: string[]): number | null {
  const q = tickers.some((t) => tradingDaysPerYear(t, sectorMap[t] ?? '') === 365) ? 365 : 252
  const d = r.dailyReturns
  if (d.length <= 30) return null
  const mean = d.reduce((a, b) => a + b, 0) / d.length
  const sd = Math.sqrt(Math.max(d.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, d.length - 1), 0))
  if (!(sd > 0)) return null
  return ((mean - getRiskFreeRateSync(365) / q) / sd) * Math.sqrt(q)
}

function metricsOf(r: PortfolioBacktestResult, tickers: string[]): SegMetrics {
  // MAR = annualized return / maxDD (rotation-experiment convention).
  const mar = r.maxDrawdown > 0 ? r.annualizedReturn / r.maxDrawdown : null
  return {
    totalReturnPct: Number((r.totalReturn * 100).toFixed(2)),
    sharpeLegacyHurdle: r3(legacyHurdleSharpe(r, tickers)),
    sharpeExcess: r3(r.sharpeRatio),
    comparatorSharpe: r3(r.comparatorSharpe),
    sharpeDiffZ: r3(r.sharpeDiffZ),
    maxDrawdownPct: Number((r.maxDrawdown * 100).toFixed(2)),
    mar: r3(mar),
    trades: r.totalTrades,
    winRatePct: Number((r.winRate * 100).toFixed(2)),
    avgGrossExposurePct: r.avgGrossExposure != null ? Number((r.avgGrossExposure * 100).toFixed(2)) : null,
    avgExposureProxy: Number(r.avgConcurrentPositions.toFixed(2)),
  }
}

console.log('Loading instruments…')
const { instrumentData, sectorMap } = loadAllInstruments()
console.log(`Universe: ${Object.keys(instrumentData).length} instruments`)

interface SegmentRow {
  year: string
  bars: Record<string, number>
  byHold: Record<string, SegMetrics>
  h60BeatsH20LegacySharpe: boolean
  h60BeatsH20ExcessSharpe: boolean
  h60BeatsH20Mar: boolean
  /** The pre-registered rule (Sharpe OR MAR) with the legacy Sharpe. */
  h60BeatsLegacy: boolean
  /** The pre-registered rule (Sharpe OR MAR) with the excess Sharpe. */
  h60BeatsExcess: boolean
}

const segments: SegmentRow[] = []
const t0 = Date.now()

for (const year of SEGMENT_YEARS) {
  const segData: Record<string, OhlcvRow[]> = {}
  for (const [t, rows] of Object.entries(instrumentData)) {
    const sliced = sliceSegment(rows, year)
    if (sliced.length >= 252) segData[t] = sliced
  }
  const nInst = Object.keys(segData).length
  process.stdout.write(`\nSegment ${year} (${nInst} instruments): `)

  const byHold: Record<string, SegMetrics> = {}
  for (const h of [...DECISION_HOLDS, ...CONTEXT_HOLDS]) {
    const res = runPortfolioBacktest(segData, sectorMap, {
      ...DEFAULT_PORTFOLIO_CONFIG,
      exit: { ...LABEL_MATCHED_EXIT_CONFIG, maxHoldDays: h },
    })
    byHold[`H${h}`] = metricsOf(res, Object.keys(segData))
    process.stdout.write(`H${h}✓ `)
  }
  console.log()

  const h20 = byHold.H20
  const h60 = byHold.H60
  const beats = (a: number | null, b: number | null) => (a ?? -Infinity) > (b ?? -Infinity)
  const h60BeatsH20LegacySharpe = beats(h60.sharpeLegacyHurdle, h20.sharpeLegacyHurdle)
  const h60BeatsH20ExcessSharpe = beats(h60.sharpeExcess, h20.sharpeExcess)
  const h60BeatsH20Mar = beats(h60.mar, h20.mar)
  segments.push({
    year,
    bars: { universe: nInst },
    byHold,
    h60BeatsH20LegacySharpe,
    h60BeatsH20ExcessSharpe,
    h60BeatsH20Mar,
    h60BeatsLegacy: h60BeatsH20LegacySharpe || h60BeatsH20Mar,
    h60BeatsExcess: h60BeatsH20ExcessSharpe || h60BeatsH20Mar,
  })
}

const count = (f: (s: SegmentRow) => boolean) => segments.filter(f).length
const beatsLegacy = count((s) => s.h60BeatsLegacy)
const beatsExcess = count((s) => s.h60BeatsExcess)
const beatsMarOnly = count((s) => s.h60BeatsH20Mar)
const beatsExcessSharpeOnly = count((s) => s.h60BeatsH20ExcessSharpe)
const verdictOf = (n: number) => (n >= 3 ? 'ADOPT H=60' : 'KEEP H=20')
const verdict = verdictOf(beatsExcess)
const flips = verdictOf(beatsExcess) !== 'ADOPT H=60'

mkdirSync(outDir, { recursive: true })
const outPath = join(outDir, 'hold-horizon-decision.json')
// The 2026-07-16 decision record is preserved verbatim; only `q143ReRun` is (re)written.
const prior: Record<string, unknown> = existsSync(outPath)
  ? (JSON.parse(readFileSync(outPath, 'utf-8')) as Record<string, unknown>)
  : {}
const lastBar = Object.values(instrumentData)
  .map((rows) => rows[rows.length - 1]?.time ?? 0)
  .reduce((a, b) => Math.max(a, b), 0)
const payload = {
  ...prior,
  q143ReRun: {
    timestamp: new Date().toISOString(),
    why:
      'Q-143 / EX-5: the 2026-07-16 Sharpe leg was the idle-cash hurdle, which rises with exposure; H60 held more in every segment. Re-run on the current fixtures with both constructions.',
    fixturesLastBarDate: new Date(lastBar * 1000).toISOString().slice(0, 10),
    decisionRule:
      'PRE-REGISTERED (unchanged): adopt H=60 iff H60 beats H20 on Sharpe OR MAR in >= 3 of 4 OOS segments (2023, 2024, 2025, 2026). H=40 is context only.',
    constructions: {
      sharpeLegacyHurdle: '(mean(r) − rf)/sd(r)·√q on the mostly-cash ledger — the 2026-07-16 construction, recomputed from the engine daily returns',
      sharpeExcess: 'D_t = r_t − w_{t−1}·rf (Sharpe 1994), headline min(iid, Lo 2002) — lib/quant/excessSharpe.ts',
      comparatorSharpe: 'equal-weight price-only buy-and-hold of the segment universe, same construction, w = 1',
      avgGrossExposurePct: 'mean over marks of position value / equity',
    },
    signalPath: 'QUANTAN_USE_ENHANCED_SIGNAL=0 (production path)',
    segments,
    segmentsWhereH60Beats: {
      legacySharpeOrMar: beatsLegacy,
      excessSharpeOrMar: beatsExcess,
      marOnly: beatsMarOnly,
      excessSharpeOnly: beatsExcessSharpeOnly,
    },
    verdictUnderExcessConstruction: verdict,
    flipsTheShippedDecision: flips,
  },
}
writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n')

console.log('\n=== HOLD-HORIZON DECISION — H60 vs H20 ===')
for (const s of segments) {
  console.log(
    `\n${s.year}:` +
      Object.entries(s.byHold)
        .map(
          ([k, m]) =>
            `\n  ${k.padEnd(4)} ret ${String(m.totalReturnPct).padStart(7)}%  Sharpe legacy ${String(m.sharpeLegacyHurdle).padStart(7)} excess ${String(m.sharpeExcess).padStart(6)} (B&H ${m.comparatorSharpe}, z ${m.sharpeDiffZ})  maxDD ${String(m.maxDrawdownPct).padStart(6)}%  MAR ${String(m.mar).padStart(7)}  invested ${m.avgGrossExposurePct}%  trades ${String(m.trades).padStart(3)}  WR ${m.winRatePct}%`,
        )
        .join('') +
      `\n  H60 beats H20: legacy Sharpe=${s.h60BeatsH20LegacySharpe} excess Sharpe=${s.h60BeatsH20ExcessSharpe} MAR=${s.h60BeatsH20Mar}`,
  )
}
console.log(`\nSegments where H60 beats H20 — legacy rule ${beatsLegacy}/4, excess rule ${beatsExcess}/4, MAR alone ${beatsMarOnly}/4, excess Sharpe alone ${beatsExcessSharpeOnly}/4 → ${verdict}${flips ? '  ** FLIPS THE SHIPPED DECISION **' : ''}`)
console.log(`Elapsed ${((Date.now() - t0) / 1000).toFixed(0)}s`)
console.log(`Saved to: ${outPath}`)
