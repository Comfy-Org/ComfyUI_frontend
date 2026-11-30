import { describe, expect, it } from 'vitest'

import { compactLegacyWidgetValues } from './legacyWidgetValues'

const T = true
const F = false

describe('compactLegacyWidgetValues', () => {
  it.for([
    {
      name: 'drops a mid-list hole',
      serializes: [T, F, T],
      saved: [20, null, 12345],
      expected: [20, 12345]
    },
    {
      name: 'drops a hole when the array ends at the last serialising widget',
      serializes: [T, F, T, F],
      saved: [20, null, 12345],
      expected: [20, 12345]
    },
    {
      name: 'drops holes when the array covers trailing skipped widgets',
      serializes: [T, F, T, F],
      saved: [20, null, 12345, null],
      expected: [20, 12345]
    },
    {
      name: 'keeps a compact array matching the serialising count',
      serializes: [T, F, T, F],
      saved: [null, 12345],
      expected: [null, 12345]
    },
    {
      name: 'keeps a compact array with a value in a skipped slot',
      serializes: [T, F, T],
      saved: [20, 12345, 99],
      expected: [20, 12345, 99]
    },
    {
      name: 'keeps an array whose only skipped widgets are trailing',
      serializes: [T, T, F],
      saved: [20, 12345, null],
      expected: [20, 12345, null]
    },
    {
      name: 'keeps an array longer than the widget list',
      serializes: [T, F, T],
      saved: [20, null, 12345, 7],
      expected: [20, null, 12345, 7]
    }
  ])('$name', ({ serializes, saved, expected }) => {
    expect(compactLegacyWidgetValues(serializes, saved)).toEqual(expected)
  })
})
