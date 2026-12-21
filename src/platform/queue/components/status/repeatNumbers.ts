import { countBy } from 'es-toolkit'

/** Numbers the names that repeat, in the order given; a unique name gets none. */
export function repeatNumbers(names: readonly string[]) {
  const totals = countBy(names, (name) => name)
  return names.map((name, index) =>
    totals[name] > 1
      ? names.slice(0, index + 1).filter((other) => other === name).length
      : undefined,
  )
}
