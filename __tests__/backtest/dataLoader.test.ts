import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/**
 * Tests for lib/backtest/dataLoader.ts
 *
 * Closes F8.1 (sub-task: dataLoader). Verifies:
 *   - loadLocalData reads JSON, returns null on missing/invalid files
 *   - loadStockHistory keeps dividends and drops rows with a non-finite price
 *   - availableTickers lists the data files, dot/dash translation
 *
 * fs is mocked so the test doesn't depend on a populated scripts/backtestData
 * directory.
 */

vi.mock('fs', () => ({
  readFileSync: vi.fn(),
  existsSync: vi.fn(),
  readdirSync: vi.fn(),
}))

import * as fs from 'fs'
import { loadLocalData, loadStockHistory, loadBtcHistory, availableTickers } from '@/lib/backtest/dataLoader'

const mockedFs = fs as unknown as {
  readFileSync: ReturnType<typeof vi.fn>
  existsSync: ReturnType<typeof vi.fn>
  readdirSync: ReturnType<typeof vi.fn>
}
beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('loadLocalData', () => {
  it('returns null when file does not exist', () => {
    mockedFs.existsSync.mockReturnValue(false)
    expect(loadLocalData('AAPL')).toBeNull()
    expect(mockedFs.readFileSync).not.toHaveBeenCalled()
  })

  it('reads and parses JSON when file exists', () => {
    mockedFs.existsSync.mockReturnValue(true)
    const fixture = {
      ticker: 'AAPL',
      sector: 'Technology',
      fetchedAt: '2026-04-01',
      candles: [{ time: 1700000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100 }],
    }
    mockedFs.readFileSync.mockReturnValue(JSON.stringify(fixture))
    const result = loadLocalData('AAPL')
    expect(result).toEqual(fixture)
  })

  it('translates dotted tickers to dashed filenames (BRK.B → BRK-B.json)', () => {
    mockedFs.existsSync.mockReturnValue(false)
    loadLocalData('BRK.B')
    const path = (mockedFs.existsSync.mock.calls[0]?.[0] ?? '') as string
    expect(path).toMatch(/BRK-B\.json$/)
    expect(path).not.toMatch(/BRK\.B\.json$/)
  })

  it('returns null on JSON parse error (silent recovery)', () => {
    mockedFs.existsSync.mockReturnValue(true)
    mockedFs.readFileSync.mockReturnValue('{not-json')
    expect(loadLocalData('AAPL')).toBeNull()
  })

  it('returns null when readFileSync throws (e.g. EACCES)', () => {
    mockedFs.existsSync.mockReturnValue(true)
    mockedFs.readFileSync.mockImplementation(() => {
      throw new Error('EACCES')
    })
    expect(loadLocalData('AAPL')).toBeNull()
  })
})

describe('loadStockHistory', () => {
  it('preserves the optional per-bar dividend through the JSON path (F1.5)', () => {
    mockedFs.existsSync.mockReturnValue(true)
    mockedFs.readFileSync.mockReturnValue(
      JSON.stringify({
        ticker: 'AAPL',
        sector: 'X',
        fetchedAt: '',
        candles: [
          { time: 1700000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100 },
          { time: 1700086400, open: 1.5, high: 2, low: 1, close: 1.8, volume: 100, dividend: 0.25 },
        ],
      })
    )
    const rows = loadStockHistory('AAPL')
    expect(rows).toHaveLength(2)
    expect(rows[0].dividend).toBeUndefined()
    expect(rows[1].dividend).toBe(0.25)
  })

  it('reads the rows of the data file', () => {
    mockedFs.existsSync.mockReturnValue(true)
    mockedFs.readFileSync.mockReturnValue(
      JSON.stringify({
        ticker: 'AAPL',
        sector: 'X',
        fetchedAt: '',
        candles: [{ time: 1700000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100 }],
      })
    )
    const rows = loadStockHistory('AAPL')
    expect(rows).toEqual([{ time: 1700000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100 }])
  })

  it('drops rows with non-finite OHLC', () => {
    mockedFs.existsSync.mockReturnValue(true)
    mockedFs.readFileSync.mockReturnValue(
      JSON.stringify({
        ticker: 'AAPL',
        sector: 'X',
        fetchedAt: '',
        candles: [
          { time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100 }, // valid
          { time: 2, open: NaN, high: 2, low: 0.5, close: 1.5, volume: 100 }, // invalid open
          { time: 3, open: 1, high: null as unknown as number, low: 0.5, close: 1.5, volume: 100 }, // invalid high
          { time: 4, open: 1, high: 2, low: 0.5, close: 1.5 }, // missing volume → defaults 0
        ],
      })
    )
    const rows = loadStockHistory('AAPL')
    expect(rows).toHaveLength(2)
    expect(rows[0].time).toBe(1)
    expect(rows[1].time).toBe(4)
    expect(rows[1].volume).toBe(0)
  })

  it('returns an empty array when there is no data file', () => {
    mockedFs.existsSync.mockReturnValue(false)
    expect(loadStockHistory('UNKNOWN')).toEqual([])
  })
})

describe('loadBtcHistory', () => {
  it('reads BTC.json and sanitizes non-finite rows', () => {
    mockedFs.existsSync.mockReturnValue(true)
    mockedFs.readFileSync.mockReturnValue(
      JSON.stringify({
        ticker: 'BTC',
        sector: 'Crypto',
        fetchedAt: '',
        candles: [
          { time: 1, open: 50000, high: 51000, low: 49500, close: 50500, volume: 1 },
          { time: 2, open: Infinity, high: 51000, low: 49500, close: 50500, volume: 1 }, // dropped
        ],
      })
    )
    const rows = loadBtcHistory()
    expect(rows).toHaveLength(1)
    expect(rows[0].close).toBe(50500)
  })

  it('returns empty array when BTC file is missing', () => {
    mockedFs.existsSync.mockReturnValue(false)
    expect(loadBtcHistory()).toEqual([])
  })
})

describe('availableTickers', () => {
  it('lists the data files, sorted, in the notation of the site', () => {
    mockedFs.existsSync.mockReturnValue(true)
    mockedFs.readdirSync.mockReturnValue(['MSFT.json', 'BRK-B.json', 'README.md', 'AAPL.json'] as never)
    expect(availableTickers()).toEqual(['AAPL', 'BRK.B', 'MSFT'])
  })

  it('returns nothing when the data folder is missing', () => {
    mockedFs.existsSync.mockReturnValue(false)
    expect(availableTickers()).toEqual([])
  })
})
