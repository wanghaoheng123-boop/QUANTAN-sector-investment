import { describe, expect, it } from 'vitest'
import { unmatchedSelection } from '@/lib/backtest/tickerSelection'

describe('unmatchedSelection — tokens the /api/backtest filter matched nothing for (Q-168)', () => {
  const universe = [{ ticker: 'AAPL' }, { ticker: 'BRK.B' }, { ticker: 'BTC' }]

  it('names a typo', () => {
    expect(unmatchedSelection(['AAPLL'], universe)).toEqual(['AAPLL'])
  })
  it('does not flag a share class in either spelling (I6 SSOT, as the route canonicalises)', () => {
    expect(unmatchedSelection(['BRK-B', 'brk.b', 'BRK.B'], universe)).toEqual([])
  })
  it('names a token the route cannot normalise at all', () => {
    expect(unmatchedSelection(['%G1', 'A$B'], universe)).toEqual(['%G1', 'A$B'])
  })
  it('keeps selection order and leaves matched tokens out', () => {
    expect(unmatchedSelection(['ZZZZ', 'AAPL', 'BTC', 'QQQQ'], universe)).toEqual(['ZZZZ', 'QQQQ'])
  })
  it('an instrument returned with no data (candles 0) still counts as matched', () => {
    expect(unmatchedSelection(['NVDA'], [{ ticker: 'NVDA' }])).toEqual([])
  })
})
