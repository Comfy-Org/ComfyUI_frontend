import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'

import { parseSlotTypes } from '@/lib/litegraph/src/strings'

import type { ISlotType, Positionable } from '@comfyorg/graph-model/interfaces'

let isGraphNode: (item: Positionable) => item is LGraphNode

export function legacyArrayItem<T>(
  items: readonly T[],
  index: number,
): T | undefined {
  return items[index]
}

export function provideGraphNodeGuard(guard: typeof isGraphNode): void {
  isGraphNode = guard
}

export function getAllNestedItems(
  items: ReadonlySet<Positionable>,
): Set<Positionable> {
  const allItems = new Set<Positionable>()
  for (const item of items) addRecursively(item, allItems)
  return allItems

  function addRecursively(
    item: Positionable,
    flatSet: Set<Positionable>,
  ): void {
    if (flatSet.has(item) || item.pinned) return
    flatSet.add(item)
    if (item.children) {
      for (const child of item.children) addRecursively(child, flatSet)
    }
  }
}

export function getDraggedItems(
  selected: Set<Positionable>,
  event: Pick<MouseEvent, 'ctrlKey' | 'metaKey'>,
): Set<Positionable> {
  const moveGroupOnly = event.ctrlKey || event.metaKey
  return moveGroupOnly ? selected : getAllNestedItems(selected)
}

export function findFirstNode(
  items: Iterable<Positionable>,
): LGraphNode | undefined {
  for (const item of items) {
    if (isGraphNode(item)) return item
  }
}

type FreeSlotResult<T extends { type: ISlotType }> =
  | { index: number; slot: T }
  | undefined

export function findFreeSlotOfType<T extends { type: ISlotType }>(
  slots: T[],
  type: ISlotType,
  hasNoLinks: (slot: T, index: number) => boolean,
) {
  if (!slots.length) return

  let occupiedSlot: FreeSlotResult<T>
  let wildSlot: FreeSlotResult<T>
  let occupiedWildSlot: FreeSlotResult<T>

  const validTypes = parseSlotTypes(type)

  for (const [index, slot] of slots.entries()) {
    const slotTypes = parseSlotTypes(slot.type)

    for (const validType of validTypes) {
      for (const slotType of slotTypes) {
        if (slotType === validType) {
          if (hasNoLinks(slot, index)) {
            return { index, slot }
          }
          occupiedSlot ??= { index, slot }
        } else if (!wildSlot && (validType === '*' || slotType === '*')) {
          if (hasNoLinks(slot, index)) {
            wildSlot = { index, slot }
          } else {
            occupiedWildSlot ??= { index, slot }
          }
        }
      }
    }
  }
  return wildSlot ?? occupiedSlot ?? occupiedWildSlot
}
