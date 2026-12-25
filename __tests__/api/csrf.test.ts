import { describe, it, expect } from 'vitest'
import { validateCsrf } from '@/lib/api/csrf'

describe('csrf (Q-036)', () => {
  it('rejects missing token', () => {
    const req = new Request('http://localhost/api/backtest', { method: 'POST' })
    expect(validateCsrf(req)).toBe(false)
  })

  })
