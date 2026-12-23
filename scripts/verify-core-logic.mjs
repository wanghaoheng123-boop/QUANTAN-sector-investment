/**
 * Pure-logic checks (no Next.js) — mirrors the session direction rules.
 * Run: node scripts/verify-core-logic.mjs
 */

function sessionDirection(changePct) {
  if (changePct > 0.01) return 'BUY'
  if (changePct < -0.01) return 'SELL'
  return 'HOLD'
}

function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg)
    process.exit(1)
  }
  console.log('  ✓', msg)
}

console.log('sessionDirection')
assert(sessionDirection(0.5) === 'BUY', '>0.01 → BUY (UP token)')
assert(sessionDirection(-0.5) === 'SELL', '<-0.01 → SELL (DOWN token)')
assert(sessionDirection(0) === 'HOLD', '0 → HOLD')
assert(sessionDirection(0.005) === 'HOLD', 'tiny move → HOLD')

console.log('\nAll verify-core-logic checks passed.')
