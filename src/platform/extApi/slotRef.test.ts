import { describe, expect, it } from 'vitest'

import { buildSlotRecords, resolveSlotRef, slotRefFromSlot } from './slotRef'

describe('slotRef', () => {
  const promotedSlots = buildSlotRecords([
    { name: 'image', type: 'IMAGE', isWidgetInput: false, isConnected: false },
    { name: 'image', type: 'IMAGE', isWidgetInput: false, isConnected: true },
    { name: '', type: '*', isWidgetInput: false, isConnected: false },
    { name: 'mask', type: 'MASK', isWidgetInput: false, isConnected: false }
  ])

  it('assigns monotonic occurrence numbers per duplicate slot name', () => {
    expect(
      promotedSlots.map((slot) => ({
        index: slot.index,
        name: slot.name,
        occurrence: slot.occurrence
      }))
    ).toEqual([
      { index: 0, name: 'image', occurrence: 0 },
      { index: 1, name: 'image', occurrence: 1 },
      { index: 2, name: '', occurrence: 0 },
      { index: 3, name: 'mask', occurrence: 0 }
    ])
  })

  it.for([
    {
      label: 'unique slot by name',
      ref: { slot: 'mask' },
      expectedIndex: 3
    },
    {
      label: 'duplicate slot by explicit occurrence 0',
      ref: { slot: 'image', occurrence: 0 },
      expectedIndex: 0
    },
    {
      label: 'duplicate slot by explicit occurrence 1',
      ref: { slot: 'image', occurrence: 1 },
      expectedIndex: 1
    },
    {
      label: 'unnamed Reroute slot by index',
      ref: { index: 2 },
      expectedIndex: 2
    }
  ])('resolves $label', ({ ref, expectedIndex }) => {
    const result = resolveSlotRef(promotedSlots, ref)
    expect(result).toEqual({
      ok: true,
      slot: promotedSlots[expectedIndex]
    })
  })

  it.for([
    {
      label: 'ambiguous duplicate name without occurrence',
      ref: { slot: 'image' },
      reason: 'ambiguous_slot'
    },
    {
      label: 'unknown slot name',
      ref: { slot: 'missing' },
      reason: 'entity_not_found'
    },
    {
      label: 'missing occurrence on duplicate name',
      ref: { slot: 'image', occurrence: 5 },
      reason: 'entity_not_found'
    },
    {
      label: 'out-of-bounds index',
      ref: { index: 99 },
      reason: 'entity_not_found'
    },
    {
      label: 'negative index',
      ref: { index: -1 },
      reason: 'entity_not_found'
    }
  ])('refuses $label with $reason', ({ ref, reason }) => {
    const result = resolveSlotRef(promotedSlots, ref)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe(reason)
    }
  })

  it('builds stable SlotRefs for unique, duplicate, and unnamed slots', () => {
    expect(
      promotedSlots.map((slot) => slotRefFromSlot(promotedSlots, slot))
    ).toEqual([
      { slot: 'image', occurrence: 0 },
      { slot: 'image', occurrence: 1 },
      { index: 2 },
      { slot: 'mask' }
    ])
  })
})
