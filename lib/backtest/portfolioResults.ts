/**
 * Boundary parser for `scripts/portfolio-backtest-results.json`.
 *
 * Only the OUT-OF-SAMPLE block is surfaced. The file also carries an in-sample
 * ranking (`isRanking`) and the selected configuration; neither is exposed
 * here, because an in-sample "best" is the number I5 says never to headline.
 * `isRanking` is read for its LENGTH only, as the count of configurations
 * compared in-sample (the trial count behind the one OOS validation).
 *
 * Parse, don't validate: any shape mismatch yields `{ ok: false, reason }`
 * with the failing paths named, never a partial render.
 */
import { z } from 'zod'
import { readFileSync } from 'fs'

const ResultsSchema = z.object({
  timestamp: z.string().optional(),
  instruments: z.number().int().nonnegative().optional(),
  protocol: z.object({ oosBoundary: z.string().min(1) }),
  oosValidation: z.object({
    totalTrades: z.number().int().nonnegative(),
    sharpeRatio: z.number().finite(),
  }),
  isRanking: z.array(z.unknown()).optional(),
})

export interface OosSummary {
  trades: number
  sharpe: number
  /** OOS window start (inclusive), as recorded in the file's protocol. */
  oosFrom: string
  /** Configurations compared in-sample; null when the file does not say. */
  configsCompared: number | null
  instruments: number | null
  computedAt: string | null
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
      sharpe: d.oosValidation.sharpeRatio,
      oosFrom: d.protocol.oosBoundary,
      configsCompared: d.isRanking ? d.isRanking.length : null,
      instruments: d.instruments ?? null,
      computedAt: d.timestamp ?? null,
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
