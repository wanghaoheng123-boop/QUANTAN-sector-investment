import { expect, it } from 'vitest'
import { volumeUnit } from '@/lib/format'

// Measured 2027-01-01: the volume of BTC-USD is a fortieth of its market value a day, so it is dollars, not coins.
it.each([
  ['EQUITY', 'USD', 'shares'], ['ETF', 'GBp', 'shares'], ['CRYPTOCURRENCY', 'USD', 'USD'], ['CRYPTOCURRENCY', 'EUR', 'EUR'],
  ['CRYPTOCURRENCY', undefined, null], ['FUTURE', 'USD', 'contracts'], ['INDEX', 'USD', null], ['CURRENCY', 'USD', null], [undefined, 'USD', null],
])('%s in %s: %s', (type, currency, unit) => { expect(volumeUnit(type, currency)).toBe(unit) })
