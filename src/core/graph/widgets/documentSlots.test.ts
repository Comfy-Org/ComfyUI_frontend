import { describe, expect, it } from 'vitest'

import { documentInputIndex } from './documentSlots'

describe('documentInputIndex', () => {
  const names = ['anything', undefined, undefined]

  it('addresses a named input by its document name', () => {
    expect(documentInputIndex(['a', 'b'], { name: 'b' }, 0)).toBe(1)
  })

  it.for([1, 2])(
    'addresses an unnamed live input %i by index when the document slot there has no name',
    (liveSlot) => {
      expect(documentInputIndex(names, { name: '' }, liveSlot)).toBe(liveSlot)
    },
  )

  it('does not address an unnamed live input to a named document slot', () => {
    expect(documentInputIndex(names, { name: '' }, 0)).toBeUndefined()
  })

  it('does not address an unnamed live input past the document slots', () => {
    expect(documentInputIndex(names, { name: '' }, 3)).toBeUndefined()
  })

  it('still reports a named live input the document lacks', () => {
    expect(documentInputIndex(names, { name: 'image' }, 1)).toBeUndefined()
  })
})
