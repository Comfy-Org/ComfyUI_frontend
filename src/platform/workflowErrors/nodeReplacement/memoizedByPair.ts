/** Wraps a comparison of two objects so each pair is compared once; holds no object alive. */
export function memoizedByPair<A extends object, B extends object>(
  compare: (a: A, b: B) => boolean
) {
  const results = new WeakMap<A, WeakMap<B, boolean>>()
  return (a: A, b: B): boolean => {
    const byB = results.get(a) ?? new WeakMap<B, boolean>()
    results.set(a, byB)
    const cached = byB.get(b)
    if (cached !== undefined) return cached
    const result = compare(a, b)
    byB.set(b, result)
    return result
  }
}
