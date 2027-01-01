import { describe, it, expect } from 'vitest'
import { validateCsrf } from '@/lib/api/csrf'

describe('csrf (Q-036)', () => {
  const post = (header: string, cookie: string) =>
    new Request('http://localhost/api/backtest', {
      method: 'POST',
      headers: { 'x-quantan-csrf': header, cookie: `quantan_csrf=${cookie}` },
    })

  it('rejects missing token', () => {
    const req = new Request('http://localhost/api/backtest', { method: 'POST' })
    expect(validateCsrf(req)).toBe(false)
  })

  it('accepts matching header and cookie', () => {
    expect(validateCsrf(post('test-token-a', 'test-token-a'))).toBe(true)
  })

  it('rejects a header that differs from the cookie', () => {
    expect(validateCsrf(post('test-token-a', 'test-token-b'))).toBe(false)
  })
})
