import { formatPercent } from '@/lib/format'

export function fmtB(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return '—'
  const abs = Math.abs(n)
  if (abs >= 1e12) return `${(n / 1e12).toFixed(2)}T`
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`
  if (abs >= 1e3) return `${(n / 1e3).toFixed(2)}K`
  return n.toFixed(2)
}

export function fmtPct(n: number | null | undefined) {
  // SSOT: lib/format.formatPercent (2 decimals, unsigned).
  return formatPercent(n, 2)
}

export function isLlmConnectivityCode(code: string | null): boolean {
  if (!code) return false
  return [
    'backend_not_configured',
    'backend_unreachable',
    'failed_to_fetch',
    'analysis_timeout',
    'network_error',
    'parse_error',
    'invalid_trading_agents_base',
  ].includes(code)
}

export function isLlmProviderAuthFailure(code: string | null, message: string): boolean {
  if (code === 'invalid_api_key' || code === 'provider_required_with_api_key') return true
  if (code !== 'upstream_error') return false
  const m = message.toLowerCase()
  return (
    /\b401\b/.test(m) ||
    /\b403\b/.test(m) ||
    m.includes('unauthorized') ||
    m.includes('incorrect api key') ||
    m.includes('invalid api key') ||
    m.includes('invalid api_key') ||
    m.includes('authentication') ||
    (m.includes('api key') && (m.includes('invalid') || m.includes('incorrect')))
  )
}

/**
 * Q-175: debt/equity is a RATIO by the time it reaches the client (the payload
 * converts Yahoo's percent), so it renders with an "x": 0.84286 -> "0.84x".
 * A negative value is negative book equity, where the ratio means nothing: a
 * dash with the reason, never a number (design invariants I1/I2). A figure the
 * payload rejected at its unit check shows that reason instead (red-team R1).
 */
export function fmtDebtToEquity(de: number | null | undefined, unavailableReason?: string | null): string {
  if (unavailableReason) return '— (unit check failed)'
  if (de == null || !Number.isFinite(de)) return '—'
  if (de < 0) return '— (neg. book equity)'
  if (de === 0) return '0x'
  // Red-team R9: three decimals, so a value either side of the rubric's 0.5x and
  // 2x thresholds reads differently, and a trace of debt does not read as none.
  if (de < DE_DISPLAY_FLOOR) return `<${DE_DISPLAY_FLOOR}x`
  return `${de.toFixed(3)}x`
}

/**
 * Q-177: a P/E tile prints a positive multiple or a dash with its reason, never
 * a zero or negative one. `gap` is the payload's reason for a missing trailing
 * P/E; a negative forward P/E is a negative consensus EPS estimate.
 */
export function fmtPe(pe: number | null | undefined, gap?: string | null): string {
  if (gap) return `— (${gap})`
  if (pe == null || !Number.isFinite(pe) || pe === 0) return '—'
  return pe > 0 ? pe.toFixed(1) : '— (negative EPS estimate)'
}

/** Smallest debt/equity the tile prints as a number (three decimals). */
const DE_DISPLAY_FLOOR = 0.001
