import type { NodeBindable } from '@comfyorg/graph-model/nodeBindable'
export type { NodeBindable } from '@comfyorg/graph-model/nodeBindable'
import { without } from 'es-toolkit'

import type { IColorable, ISlotType } from '@comfyorg/graph-model/interfaces'

export function toClass<P, C extends P, Args extends unknown[]>(
  cls: new (instance: P, ...args: Args) => C,
  ...args: [P, ...Args]
): C {
  return args[0] instanceof cls ? args[0] : new cls(...args)
}

export function isColorable(obj: unknown): obj is IColorable {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    'setColorOption' in obj &&
    'getColorOption' in obj
  )
}

export function isNodeBindable(widget: unknown): widget is NodeBindable {
  return (
    typeof widget === 'object' &&
    widget !== null &&
    'setNodeId' in widget &&
    typeof widget.setNodeId === 'function'
  )
}

export function slotTypeKey(type: ISlotType): string | number {
  return Array.isArray(type) ? type.join(',') : type
}

export function commonType(...types: ISlotType[]): ISlotType | undefined {
  const keys = types.map(slotTypeKey)
  if (!isStrings(keys)) return undefined

  const withoutWildcards = without(keys, '*')
  if (withoutWildcards.length === 0) return '*'

  const typeLists: string[][] = withoutWildcards.map((type) => type.split(','))

  const combinedTypes = intersection(...typeLists)
  if (combinedTypes.length === 0) return undefined

  return combinedTypes.join(',')
}

function intersection(...sets: string[][]): string[] {
  const itemCounts: Record<string, number> = {}
  for (const set of sets)
    for (const item of new Set(set))
      itemCounts[item] = (itemCounts[item] ?? 0) + 1
  return Object.entries(itemCounts)
    .filter(([, count]) => count === sets.length)
    .map(([key]) => key)
}

function isStrings(types: unknown[]): types is string[] {
  return types.every((t) => typeof t === 'string')
}
