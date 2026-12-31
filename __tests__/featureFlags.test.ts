import { afterEach, expect, it, vi } from 'vitest'
import { enhancedSignalEnabled } from '@/lib/featureFlags'

afterEach(() => vi.unstubAllEnvs())

// Q-286: outside production it was on, so `next dev` and 77 tests ran a signal that production does not.
it.each(['production', 'development', 'test'])('the research signal is off unless asked for: %s', (env) => {
  vi.stubEnv('NODE_ENV', env)
  for (const [value, on] of [[undefined, false], ['', false], ['0', false], ['false', false], ['1', true], ['true', true]] as const) {
    vi.stubEnv('QUANTAN_USE_ENHANCED_SIGNAL', value)
    expect(enhancedSignalEnabled(), String(value)).toBe(on)
  }
})
