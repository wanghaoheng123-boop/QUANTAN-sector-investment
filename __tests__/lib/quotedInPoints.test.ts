/** Q-304 — products that a review found still in dollars, each checked at Yahoo by its name on 2027-01-01. */
import { expect, it } from 'vitest'
import { quotedInPoints } from '@/lib/format'

it.each(['DXH27.NYB', 'AW=F', 'MTN=F', 'MWN=F', 'SDI=F', 'CUS=F', 'MNK=F', 'MNI=F', 'ESG=F', 'TPY=F'])('%s is an index or a share of par', (symbol) => {
  expect(quotedInPoints(symbol)).toBe(true)
})
it.each(['GC=F', 'CL=F', '6E=F', 'BTC=F', 'DX', 'ESG', 'AW'])('%s is none', (symbol) => {
  expect(quotedInPoints(symbol)).toBe(false)
})
