/**
 * Q-231 — BTC/USD price bars that are as long as their label says.
 *
 * The page asked CoinGecko, which picks its own bar length: "1D" bars were four
 * days long, "1H" four hours, "5m" and "15m" thirty minutes, all with a made-up
 * volume of 1, while the live stream added true bars at the end. Every answer is
 * now checked for its length before it is used, whoever sent it.
 *
 * Kraken first, because the live stream is Kraken's; Coinbase when it fails.
 * The route uses this, and the page when our own server does not answer.
 */
import type { BtcCandle } from '@/lib/crypto'
import { normalizeBtcCandles } from '@/lib/normalizeBtcCandles'

const HOUR = 3_600
const DAY = 24 * HOUR

/**
 * Per timeframe: the bar length asked of each exchange, in seconds. Where an
 * exchange has no such bar, a shorter one that is grouped into it.
 * Kraken: docs.kraken.com/api/docs/rest-api/get-ohlc-data (720 bars at most).
 * Coinbase: docs.cdp.coinbase.com/exchange/reference (350 came back when measured).
 */
const ASK = {
  '1m': { kraken: 60, coinbase: 60 },
  '5m': { kraken: 300, coinbase: 300 },
  '15m': { kraken: 900, coinbase: 900 },
  '1h': { kraken: HOUR, coinbase: HOUR },
  '4h': { kraken: 4 * HOUR, coinbase: HOUR },
  '1d': { kraken: DAY, coinbase: DAY },
  '1w': { kraken: 7 * DAY, coinbase: DAY },
  '1M': { kraken: DAY, coinbase: DAY },
} as const

export type BtcInterval = keyof typeof ASK
export const isBtcInterval = (v: string): v is BtcInterval => Object.hasOwn(ASK, v)

/** Minutes per bar of Kraken's live stream; it has no monthly bars. */
export const krakenStreamMinutes = (interval: string): number | null =>
  isBtcInterval(interval) && interval !== '1M' ? ASK[interval].kraken / 60 : null

/** When the bar that contains `time` began (UTC). Kraken's weeks begin on Thursdays, like the Unix clock's. */
function barStart(interval: BtcInterval, time: number): number {
  if (interval === '1M') {
    const d = new Date(time * 1000)
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000
  }
  const length = ASK[interval].kraken
  return Math.floor(time / length) * length
}

type Bar = BtcCandle & { time: number }

/**
 * Are these bars `seconds` long? An exchange leaves out minutes without a trade,
 * so a gap may be several bars, but most follow each other directly.
 */
function areLong(bars: Bar[], seconds: number): boolean {
  const gaps = bars.slice(1).map((b, i) => b.time - bars[i].time)
  return gaps.every((g) => g % seconds === 0) && gaps.filter((g) => g === seconds).length * 2 > gaps.length
}

/** Shorter bars → the timeframe's bars. A first one whose beginning is missing is left out. */
function group(bars: Bar[], interval: BtcInterval): Bar[] {
  const out: Bar[] = []
  for (const b of bars) {
    const time = barStart(interval, b.time)
    const last = out.at(-1)
    if (last?.time === time) {
      last.high = Math.max(last.high, b.high)
      last.low = Math.min(last.low, b.low)
      last.close = b.close
      last.volume += b.volume
    } else if (out.length > 0 || b.time === time) out.push({ ...b, time })
  }
  return out
}

/** [time, open, high, low, close, volume] in the exchange's own order → sorted, valid bars. */
function toBars(rows: unknown, [t, o, h, l, c, v]: readonly number[]): Bar[] {
  if (!Array.isArray(rows)) throw new Error('no list of bars')
  const read = rows.filter(Array.isArray).map((r) => {
    const n = (i: number) => parseFloat(String(r[i]))
    return { time: n(t), open: n(o), high: n(h), low: n(l), close: n(c), volume: n(v) }
  })
  return (normalizeBtcCandles(read) as Bar[]).filter(
    (b) => b.low > 0 && b.high >= Math.max(b.open, b.close) && b.low <= Math.min(b.open, b.close),
  )
}

/** Reads a URL as JSON; throws when the exchange refuses or takes too long. */
export type ReadJson = (url: string) => Promise<unknown>

const EXCHANGES = [
  {
    source: 'Kraken',
    seconds: (i: BtcInterval) => ASK[i].kraken,
    async read(seconds: number, readJson: ReadJson) {
      const body = await readJson(`https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=${seconds / 60}`) as
        { error?: unknown[]; result?: Record<string, unknown> } | null
      if (body?.error?.length) throw new Error(String(body.error[0]))
      const rows = Object.entries(body?.result ?? {}).find(([key]) => key !== 'last')?.[1]
      return toBars(rows, [0, 1, 2, 3, 4, 6])
    },
  },
  {
    source: 'Coinbase',
    seconds: (i: BtcInterval) => ASK[i].coinbase,
    async read(seconds: number, readJson: ReadJson) {
      const rows = await readJson(`https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=${seconds}`)
      return toBars(rows, [0, 3, 2, 1, 4, 5])
    },
  },
] as const

/** The newest `limit` bars, or null when no exchange sends bars of that length. */
export async function loadBtcBars(
  interval: BtcInterval,
  limit: number,
  readJson: ReadJson,
): Promise<{ candles: BtcCandle[]; source: 'Kraken' | 'Coinbase' } | null> {
  for (const { source, seconds, read } of EXCHANGES) {
    try {
      const asked = seconds(interval)
      const bars = await read(asked, readJson)
      if (!areLong(bars, asked)) throw new Error(`${bars.length} bars, not of ${asked} s`)
      const candles = group(bars, interval).slice(-limit)
      if (candles.length > 0) return { candles, source }
    } catch (err) {
      console.warn(`[btc] no ${interval} bars from ${source}:`, err instanceof Error ? err.message : err)
    }
  }
  return null
}
