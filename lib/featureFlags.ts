/**
 * Production feature flags (Phase 15 Q-009).
 *
 * `enhancedCombinedSignal` underperforms the canonical benchmark (52.63% vs 57.05%
 * aggregate WR). It remains available for research via `npm run benchmark:enhanced`
 * and opt-in env, but is OFF by default, everywhere, until vsBaseline >= 0.
 */

/**
 * Explicit opt-in: QUANTAN_USE_ENHANCED_SIGNAL=1
 *
 * Q-093: named `useEnhancedCombinedSignal` until lint ran — the `use` prefix
 * made React's rules-of-hooks treat a plain feature flag as a hook in three
 * non-component call sites.
 */
export function enhancedSignalEnabled(): boolean {
  return /^(1|true)$/.test(process.env.QUANTAN_USE_ENHANCED_SIGNAL ?? '')
}
