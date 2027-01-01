type Rec = Record<string, unknown>

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const day = (x: unknown): string | null => (x instanceof Date && !Number.isNaN(x.getTime()) ? x.toISOString().slice(0, 10) : null)

export interface EarningsSnapshot {
  /** YYYY-MM-DD; null when Yahoo gives none, or one that is over. */
  nextEarningsDate: string | null
  /** Yahoo's own estimate, not a date the company announced. */
  nextEarningsIsEstimate: boolean
  /** The newest quarter with a reported figure; the three figures below are its own. */
  lastQuarterEnd: string | null
  lastEPSActual: number | null
  lastEPSEstimate: number | null
  /** Of both figures. Yahoo states it per quarter: TSM's are in dollars although it reports in Taiwan dollars. */
  epsCurrency: string | null
  lastSurprisePct: number | null
}

/** Reads yahoo-finance2's `calendarEvents` and `earningsHistory`: dates are Dates, and the OLDEST quarter comes first. */
export function parseEarningsSnapshot(summary: Rec, now: Date): EarningsSnapshot {
  const earnings = (summary.calendarEvents as Rec | null | undefined)?.earnings as Rec | undefined
  const announced = Array.isArray(earnings?.earningsDate) ? day(earnings.earningsDate[0]) : null
  const next = announced !== null && announced >= now.toISOString().slice(0, 10) ? announced : null

  const history = (summary.earningsHistory as Rec | null | undefined)?.history
  const last = (Array.isArray(history) ? history : [])
    .map((row: Rec | null) => ({ end: day(row?.quarter), actual: num(row?.epsActual), estimate: num(row?.epsEstimate), currency: typeof row?.currency === 'string' && row.currency !== '' ? row.currency : null }))
    .filter((q) => q.end !== null && q.actual !== null)
    .reduce<{ end: string | null; actual: number | null; estimate: number | null; currency: string | null }>(
      (a, b) => (a.end === null || b.end! > a.end ? b : a),
      { end: null, actual: null, estimate: null, currency: null },
    )

  return {
    nextEarningsDate: next,
    nextEarningsIsEstimate: next !== null && earnings?.isEarningsDateEstimate === true,
    lastQuarterEnd: last.end,
    lastEPSActual: last.actual,
    lastEPSEstimate: last.estimate,
    epsCurrency: last.currency,
    lastSurprisePct:
      last.actual !== null && last.estimate !== null && Math.abs(last.estimate) > 1e-9
        ? ((last.actual - last.estimate) / Math.abs(last.estimate)) * 100
        : null,
  }
}
