/**
 * Q-180 — a VALUE-exact serialisation for "byte-identical" comparisons.
 *
 * `JSON.stringify` is exact for finite doubles (shortest round-trip form) but
 * collapses NaN and ±Infinity to `null`, −0 to `0`, and drops `undefined`
 * properties — and the engine result holds Infinity (`profitFactor` with no
 * losing trade) and NaN-capable statistics. This keeps those distinct.
 *
 * Why not `v8.serialize`: it records V8's REPRESENTATION, not the value. The
 * same integer is written as a Smi or as a double depending on the array's
 * elements kind, which allocation-site feedback changes as the JIT warms up —
 * two equal engine results on a flat price series serialised differently once
 * earlier tests had run (seen 2026-12-22 while writing these tests). A check
 * that fails on equal values gets loosened or ignored; this one cannot.
 */
export function strictJson(value: unknown): string {
  return JSON.stringify(value, (_key, x: unknown) => {
    if (typeof x === 'number') {
      if (Number.isNaN(x)) return '__NaN__'
      if (x === Infinity) return '__+Infinity__'
      if (x === -Infinity) return '__-Infinity__'
      if (Object.is(x, -0)) return '__-0__'
    }
    return x === undefined ? '__undefined__' : x
  })
}
