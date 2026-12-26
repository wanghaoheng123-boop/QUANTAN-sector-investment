import { describe, it, expect } from 'vitest'
import { normalizeTicker, num, sanitizeError } from '@/lib/api/sanitize'

describe('normalizeTicker', () => {
  it('returns null for empty string', () => {
    expect(normalizeTicker('')).toBeNull()
    expect(normalizeTicker('   ')).toBeNull()
  })

  it('uppercases plain ticker symbols', () => {
    expect(normalizeTicker('aapl')).toBe('AAPL')
    expect(normalizeTicker('Msft')).toBe('MSFT')
  })

  it('preserves dash and dot separators', () => {
    expect(normalizeTicker('BRK-B')).toBe('BRK-B')
    expect(normalizeTicker('9988.HK')).toBe('9988.HK')
  })

  // Q-186, measured on Yahoo 2026-12-23: every dotted form on the left had no
  // price and every hyphenated form on the right had one.
  it.each([
    ['BRK.A', 'BRK-A'], ['BRK.B', 'BRK-B'], ['BF.B', 'BF-B'],
    ['HEI.A', 'HEI-A'], ['MOG.A', 'MOG-A'], ['LEN.B', 'LEN-B'],
    ['brk.b', 'BRK-B'], [' Brk.B ', 'BRK-B'], ['BRK%2EB', 'BRK-B'], ['BRK-B', 'BRK-B'],
  ])('a US share class is spelled as Yahoo spells it: %s -> %s', (raw, yahoo) => {
    expect(normalizeTicker(raw)).toBe(yahoo)
  })

  // One letter after the dot is an exchange for L, F, T and V. Measured the same
  // day: VOD.L, BMW.F and 7203.T are priced, and their hyphen forms do not exist.
  // XYZ.T and ABC.V are invented: a letters-only root, so only the exchange
  // letter can keep the dot.
  it.each(['VOD.L', 'BMW.F', '7203.T', 'XYZ.T', 'ABC.V'])('a foreign listing keeps its dot: %s', (symbol) => {
    expect(normalizeTicker(symbol)).toBe(symbol)
    expect(normalizeTicker(symbol.toLowerCase())).toBe(symbol)
  })

  it.each(['1234.A', 'A1.B', 'GC=F', 'BTC-USD', '9988.HK', 'SHOP.TO', '^VIX', 'BAC-PL', 'MKC-V', 'VOD-L', 'ABC.1', 'BRK.', 'BRK.B.C', 'BRK.B-C'])(
    'anything else is unchanged: %s', (symbol) => {
      expect(normalizeTicker(symbol)).toBe(symbol)
    })

  it('preserves futures equals sign', () => {
    expect(normalizeTicker('GC=F')).toBe('GC=F')
    expect(normalizeTicker('CL=F')).toBe('CL=F')
  })

  it('passes through ^-prefixed indices when valid', () => {
    expect(normalizeTicker('^VIX')).toBe('^VIX')
    expect(normalizeTicker('^GSPC')).toBe('^GSPC')
  })

  it('prepends ^ for known plain US index names', () => {
    expect(normalizeTicker('VIX')).toBe('^VIX')
    expect(normalizeTicker('GSPC')).toBe('^GSPC')
    expect(normalizeTicker('DJI')).toBe('^DJI')
    expect(normalizeTicker('IXIC')).toBe('^IXIC')
    expect(normalizeTicker('NDX')).toBe('^NDX')
    expect(normalizeTicker('TNX')).toBe('^TNX')
  })

  it('rejects invalid characters (script tags, paths, etc.)', () => {
    expect(normalizeTicker('<script>')).toBeNull()
    expect(normalizeTicker('AAPL;rm -rf')).toBeNull()
    expect(normalizeTicker('AAPL/path')).toBeNull()
    expect(normalizeTicker('AAPL?intra=')).toBeNull()
    expect(normalizeTicker('AAPL+MSFT')).toBeNull()
  })

  // Q-196. Yahoo priced each of these on 2026-12-23, and its search offers them.
  it.each(['TECK-B.TO', 'RCI-B.TO', 'VOLV-B.ST', 'NOVO-B.CO', 'CAR-UN.TO', 'BT-A.L', 'DX-Y.NYB'])(
    'accepts %s, a class or unit on a named exchange, unchanged', (symbol) => {
      expect(normalizeTicker(symbol)).toBe(symbol)
      expect(normalizeTicker(symbol.toLowerCase())).toBe(symbol)
    })

  it('accepts one exchange after the class, of one to three letters, and nothing else', () => {
    for (const bad of ['TECK-B.', 'TECK-B.TORO', 'TECK-B.T1', 'TECK-B.TO.TO', 'TECK-B.TO-C', 'TECK-.TO', 'BTC-USD/..', 'BTC-USD..', 'TECK-B./']) {
      expect(normalizeTicker(bad), bad).toBeNull()
    }
  })

  // Q-221. Yahoo priced each of these on 2026-12-26, and our search offers them.
  it.each(['M&M.NS', 'J&KBANK.BO', 'ARE&M.NS', 'NIFTY_FIN_SERVICE.NS', 'NIFTY_MIDCAP_100.NS', 'NIFTYMIDCAP150.NS'])(
    'accepts %s, as typed and as an address writes it', (symbol) => {
      expect(normalizeTicker(symbol.toLowerCase())).toBe(symbol)
      expect(normalizeTicker(encodeURIComponent(symbol))).toBe(symbol)
    })

  it('accepts & and _ only between the letters of a name with an ending of one to three letters', () => {
    for (const bad of ['AT&T', 'H&M', 'AAPL&X=1', 'AAPL&X=1.NS', 'M&M.NS&X=1', 'M&M.NS&X', '&M.NS', 'M&.NS', 'M&&M.NS', '^M&M.NS', 'M&M.', 'M&M.NSEI', 'A_B', '_A.NS', 'M&M-B.NS', 'M&M.N&S']) {
      expect(normalizeTicker(bad), bad).toBeNull()
    }
  })

  it('a name on an exchange has at most 24 characters', () => {
    const name = `${'A&'.repeat(10)}A.NS`
    expect(name).toHaveLength(24)
    expect(normalizeTicker(name)).toBe(name)
    expect(normalizeTicker(`A${name}`)).toBeNull()
  })

  it('normalising twice changes nothing: a long name keeps its dot', () => {
    expect(normalizeTicker('BERKSHIREHATHAWAY.B')).toBe('BERKSHIREHATHAWAY.B')
  })

  it('rejects oversized strings', () => {
    expect(normalizeTicker('A'.repeat(50))).toBeNull()
  })

  it('handles URL encoding gracefully', () => {
    expect(normalizeTicker('AAPL')).toBe('AAPL')
    expect(normalizeTicker(encodeURIComponent('BRK-B'))).toBe('BRK-B')
  })
})

describe('num', () => {
  it('returns finite numbers as-is', () => {
    expect(num(0)).toBe(0)
    expect(num(42.5)).toBe(42.5)
    expect(num(-100)).toBe(-100)
  })

  it('returns 0 for non-finite numbers', () => {
    expect(num(NaN)).toBe(0)
    expect(num(Infinity)).toBe(0)
    expect(num(-Infinity)).toBe(0)
  })

  it('returns 0 for non-number types', () => {
    expect(num(undefined)).toBe(0)
    expect(num(null)).toBe(0)
    expect(num('42')).toBe(0)  // strings are NOT coerced
    expect(num(true)).toBe(0)
    expect(num({})).toBe(0)
  })
})

describe('sanitizeError', () => {
  // We can't reliably mock NODE_ENV inside vitest without a test-env setup,
  // so we just verify the development-mode behavior (NODE_ENV !== 'production').
  it('returns Error.message in development', () => {
    const e = new Error('Boom: secret-token-123')
    const out = sanitizeError(e)
    // In test env (NODE_ENV usually 'test'), the dev path returns message.
    expect(out).toBe('Boom: secret-token-123')
  })

  it('returns String(value) for non-Error in development', () => {
    expect(sanitizeError('plain string')).toBe('plain string')
    expect(sanitizeError(42)).toBe('42')
  })
})
