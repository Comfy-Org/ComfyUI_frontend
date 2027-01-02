import { describe, expect, it } from 'vitest'

import '@/lib/litegraph/src/litegraph'

import { bypassInputIndex, bypassPassthroughType } from './bypassInputIndex'

describe('numeric 0 as a generic type', () => {
  it('carries a wildcard link through the selected input', () => {
    expect(bypassInputIndex([{ type: 0 }, { type: '*' }], '*', 0, '*')).toBe(0)
  })

  it('takes the downstream type, like other wildcards', () => {
    expect(bypassPassthroughType(0, 'IMAGE')).toBe('IMAGE')
  })
})
