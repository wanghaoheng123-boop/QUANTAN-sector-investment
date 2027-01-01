/**
 * Q-180 — a VALUE-exact serialisation for "byte-identical" comparisons.
 *
 * `JSON.stringify` is exact for finite doubles (shortest round-trip form) but
 * collapses NaN and ±Infinity to `null`, −0 to `0`, and drops `undefined`
 * properties — and the engine result holds Infinity (`profitFactor` with no
 * losing trade) and NaN-capable statistics. This keeps those distinct.
 *
 * Why not `v8.serialize`: it records how V8 HOLDS a value, not only the value
 * — an integer-valued number can be written as an int32 or as a double. Seen
 * 2026-12-22, in one run: after the per-bar resolver comparisons had warmed
 * the JIT, the reference and the product engine results on a flat 260-bar
 * series were unequal under v8.serialize (field `periodSplit` only) and equal
 * under this function. A check that fails on equal values gets loosened or
 * ignored; this one compares values.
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
