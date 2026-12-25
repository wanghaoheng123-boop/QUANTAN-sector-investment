import { formatPercent, formatPrice, formatSignedNumber, priceDigits } from '@/lib/format'

/** Prints any price of this security: its unit, and the decimals its own price needs. */
export function pricePrinter(data: { symbol: string; price: number | null; currency?: string | null }) {
  return (value: number | null | undefined) => formatPrice(value, data.currency ?? null, priceDigits(data.price, data.symbol))
}

const SCALES = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const

export function fmtB(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return '—'
  const [size, unit] = SCALES.find(([least]) => Math.abs(n) >= least) ?? [1, '']
  return formatSignedNumber(n / size).replace('+', '') + unit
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
