import type { SlotRecord, SlotRef } from './types'

/** A slot's place on its node, without the ids a record adds. */
export type SlotShape = Omit<SlotRecord, 'id' | 'nodeId' | 'side'>

export type SlotResolution<S extends SlotShape = SlotShape> =
  | { readonly ok: true; readonly slot: S }
  | {
      readonly ok: false
      readonly reason: 'entity_not_found' | 'ambiguous_slot'
      readonly message: string
    }

/** Resolves a `SlotRef` against a node's slot list, rejecting ambiguous duplicate names. */
export function resolveSlotRef<S extends SlotShape>(
  slots: readonly S[],
  ref: SlotRef
): SlotResolution<S> {
  if ('index' in ref) {
    if (
      !Number.isInteger(ref.index) ||
      ref.index < 0 ||
      ref.index >= slots.length
    ) {
      return {
        ok: false,
        reason: 'entity_not_found',
        message: `Slot index ${ref.index} is out of bounds`
      }
    }
    return { ok: true, slot: slots[ref.index] }
  }

  const matches = slots.filter((slot) => slot.name === ref.slot)
  if (matches.length === 0) {
    return {
      ok: false,
      reason: 'entity_not_found',
      message: `Slot "${ref.slot}" not found`
    }
  }

  if (ref.occurrence !== undefined) {
    const exact = matches.find((slot) => slot.occurrence === ref.occurrence)
    if (!exact) {
      return {
        ok: false,
        reason: 'entity_not_found',
        message: `Slot "${ref.slot}" occurrence ${ref.occurrence} not found`
      }
    }
    return { ok: true, slot: exact }
  }

  if (matches.length > 1) {
    return {
      ok: false,
      reason: 'ambiguous_slot',
      message: `Slot "${ref.slot}" matches ${matches.length} slots; pass occurrence or index`
    }
  }

  return { ok: true, slot: matches[0] }
}

/** Builds a stable `SlotRef` for a slot record (uses `{ index }` for unnamed slots). */
export function slotRefFromSlot(
  slots: readonly SlotShape[],
  slot: SlotShape
): SlotRef {
  if (slot.name === '') {
    return { index: slot.index }
  }
  const hasDuplicates =
    slots.filter((entry) => entry.name === slot.name).length > 1
  return hasDuplicates
    ? { slot: slot.name, occurrence: slot.occurrence }
    : { slot: slot.name }
}

/** Computes occurrence indices for slots that share a name (e.g., subgraph-promoted slots). */
export function buildSlotRecords(
  rawSlots: readonly {
    readonly name: string
    readonly label?: string
    readonly type: string
    readonly isWidgetInput: boolean
    readonly isConnected: boolean
  }[]
): readonly SlotShape[] {
  const seen = new Map<string, number>()
  return rawSlots.map((raw, index) => {
    const occurrence = seen.get(raw.name) ?? 0
    seen.set(raw.name, occurrence + 1)
    return {
      index,
      name: raw.name,
      occurrence,
      label: raw.label ?? raw.name,
      type: raw.type,
      isWidgetInput: raw.isWidgetInput,
      isConnected: raw.isConnected
    }
  })
}
