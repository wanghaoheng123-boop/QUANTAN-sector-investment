/**
 * Boundary parser for `scripts/portfolio-backtest-results.json`.
 *
 * Only the OUT-OF-SAMPLE block is surfaced. The file also carries an in-sample
 * ranking (`isRanking`) and the selected configuration; neither is exposed
 * here, because an in-sample "best" is the number I5 says never to headline.
 * `isRanking` is read for its LENGTH only, as a LOWER BOUND on the number of
 * configurations compared in-sample. No performance statistic is parsed.
 *
 * Parse, don't validate: any shape mismatch yields `{ ok: false, reason }`
 * with the failing paths named, never a partial render.
 */
import { z } from 'zod'
import { readFileSync } from 'fs'

/**
 * Fewer OOS trades than this are refused, not displayed. 30 is the usual
 * rule-of-thumb floor below which a sample mean is too unstable to describe
 * (central-limit heuristic); it is a breakage guard, not evidence of adequacy:
 * 30 overlapping trades from one window are still far from a skill test.
 */
export const MIN_OOS_TRADES = 30

/** Fewer than 2 ranked configurations means no selection happened to report. */
export const MIN_CONFIGS_COMPARED = 2

const IsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be an ISO date (YYYY-MM-DD)')
  // Date.parse rolls 2025-02-30 to 2025-03-02, so require the round trip to match.
  .refine((d) => {
    const t = new Date(`${d}T00:00:00Z`)
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d
  }, 'must be a real calendar date')

/**
 * The out-of-sample Sharpe in the file is deliberately NOT parsed: zod strips
 * unknown keys, so no performance statistic can reach the card (I5).
 */
const ResultsSchema = z.object({
  timestamp: z.string().datetime(),
  instruments: z.number().int().positive(),
  protocol: z.object({ oosBoundary: IsoDate }),
  selectedConfig: z.object({
    exitConfig: z.object({ maxHoldDays: z.number().int().positive() }),
  }),
  oosValidation: z.object({
    totalTrades: z.number().int().min(MIN_OOS_TRADES),
    maxConcurrentPositions: z.number().int().positive(),
    exitReasonBreakdown: z.object({ end_of_data: z.number().int().nonnegative().optional() }),
  }),
  isRanking: z.array(z.unknown()).min(MIN_CONFIGS_COMPARED),
})

export interface OosSummary {
  trades: number
  /** OOS window start (inclusive), as recorded in the file's protocol. */
  oosFrom: string
  /** Lower bound on configurations compared in-sample (isRanking length). */
  configsCompared: number
  instruments: number
  maxHoldDays: number
  maxConcurrentPositions: number
  /** Trades closed only because the data ended; null when not recorded. */
  endOfDataTrades: number | null
  /** Date (YYYY-MM-DD) the file was computed. */
  computedOn: string
}

export type PortfolioResultsOutcome =
  | { ok: true; oos: OosSummary }
  | { ok: false; reason: string }

export function parsePortfolioResults(raw: unknown): PortfolioResultsOutcome {
  const parsed = ResultsSchema.safeParse(raw)
  if (!parsed.success) {
    const paths = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(root)'))]
    return { ok: false, reason: `Schema mismatch: missing or invalid ${paths.join(', ')}` }
  }
  const d = parsed.data
  return {
    ok: true,
    oos: {
      trades: d.oosValidation.totalTrades,
      oosFrom: d.protocol.oosBoundary,
      configsCompared: d.isRanking.length,
      instruments: d.instruments,
      maxHoldDays: d.selectedConfig.exitConfig.maxHoldDays,
      maxConcurrentPositions: d.oosValidation.maxConcurrentPositions,
      endOfDataTrades: d.oosValidation.exitReasonBreakdown.end_of_data ?? null,
      computedOn: d.timestamp.slice(0, 10),
    },
  }
}

/** Read and parse the file; every failure is a named reason, none is swallowed. */
export function loadPortfolioResults(absPath: string): PortfolioResultsOutcome {
  let text: string
  try {
    text = readFileSync(absPath, 'utf-8')
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    return { ok: false, reason: code === 'ENOENT' ? 'Results file not found' : `Results file unreadable (${code ?? 'unknown'})` }
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'Results file is not valid JSON' }
  }
  return parsePortfolioResults(json)
}
