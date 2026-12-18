import { invalidArgument } from '@/platform/nodeApi/shared/invalidArgument'

export type TypeSelection = (type: string) => boolean

export const SELECTOR_NEEDED = 'a type name or a list of type names'

/** Refuses a selector an untyped caller got wrong, before anything is registered. */
export function checkedSelector(selector: unknown): TypeSelection {
  if (typeof selector === 'string') {
    checkedNames([selector])
    return (type) => type === selector
  }
  if (Array.isArray(selector) && selector.length > 0) {
    const types = new Set<string>(checkedNames(selector))
    return (type) => types.has(type)
  }
  throw invalidArgument('extend', SELECTOR_NEEDED, selector)
}

function checkedNames(names: readonly unknown[]): readonly string[] {
  const unusable = names.findIndex(
    (name) => typeof name !== 'string' || name === '' || name === '*'
  )
  if (unusable !== -1) {
    throw invalidArgument('extend', 'a type name', names[unusable])
  }
  return names as readonly string[]
}
