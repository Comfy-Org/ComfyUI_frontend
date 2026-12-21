import { describe, expect, it } from 'vitest'

import { chipKeyOutcome } from '@/platform/workspace/projects/chipKeyboard'

const ids = ['ben', 'cara', 'dana']

describe('chipKeyOutcome', () => {
  it.for([
    { key: 'ArrowLeft', from: undefined, to: 'dana', removed: undefined },
    { key: 'ArrowLeft', from: 'cara', to: 'ben', removed: undefined },
    { key: 'ArrowLeft', from: 'ben', to: 'ben', removed: undefined },
    { key: 'ArrowRight', from: 'ben', to: 'cara', removed: undefined },
    { key: 'ArrowRight', from: 'dana', to: undefined, removed: undefined },
    { key: 'Backspace', from: undefined, to: 'dana', removed: undefined },
    { key: 'Backspace', from: 'dana', to: 'cara', removed: 'dana' },
    { key: 'Delete', from: 'cara', to: 'dana', removed: 'cara' },
    { key: 'Delete', from: 'ben', to: 'cara', removed: 'ben' },
  ])('$key from $from highlights $to and removes $removed', (row) => {
    expect(chipKeyOutcome(ids, row.from, row.key)).toEqual({
      kind: 'handled',
      highlighted: row.to,
      ...(row.removed && { removed: row.removed }),
    })
  })

  it.for([
    { key: 'ArrowRight', from: undefined, chips: ids },
    { key: 'Delete', from: undefined, chips: ids },
    { key: 'a', from: 'cara', chips: ids },
    { key: 'Backspace', from: undefined, chips: [] },
  ])('ignores $key from $from with $chips.length chips', (row) => {
    expect(chipKeyOutcome(row.chips, row.from, row.key)).toEqual({
      kind: 'ignored',
      highlighted: undefined,
    })
  })
})
