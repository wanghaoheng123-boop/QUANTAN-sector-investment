// @vitest-environment jsdom
/** Q-307 — the hook copies the answer of /api/analytics field by field, so a field it forgets never reaches the page. Invented figures. */
import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useQuantLabFundamentals } from '@/components/stock/quantlab/hooks/useQuantLabFundamentals'

afterEach(() => vi.unstubAllGlobals())

it('every figure of the answer arrives', async () => {
  const answer = {
    winRate252d: 0.51, betaVsSpyLogReturns: 1.3, betaStandardError: 0.09, correlationVsSpy1y: 0.4,
    dividendYield: 0.02, avgVolume3m: 7e6, volumeUnit: 'EUR', note: 'A note.',
  }
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ symbol: 'X', ...answer }))))
  const { result } = renderHook(() => useQuantLabFundamentals('X', 'technicals'))
  await waitFor(() => expect(result.current.adv).toEqual(answer))
})
