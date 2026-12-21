import { describe, expect, it } from 'vitest'

import { nextUntitledNumber } from '@/platform/workspace/projects/untitledProjectName'

const formatUntitled = (number: number) => `Untitled ${number}`

describe('nextUntitledNumber', () => {
  it('returns 1 when there are no existing projects', () => {
    expect(nextUntitledNumber([], formatUntitled)).toBe(1)
  })

  it('fills the lowest free gap among existing Untitled names', () => {
    expect(
      nextUntitledNumber(['Untitled 1', 'Untitled 3'], formatUntitled),
    ).toBe(2)
  })

  it('ignores names that do not match the Untitled N pattern', () => {
    expect(
      nextUntitledNumber(
        ['Default', 'Brand', 'Untitled', 'Untitled draft', 'My Untitled 1'],
        formatUntitled,
      ),
    ).toBe(1)
  })

  it('matches existing names case-insensitively and ignores surrounding whitespace', () => {
    expect(
      nextUntitledNumber([' untitled 1 ', 'UNTITLED 2'], formatUntitled),
    ).toBe(3)
  })

  it('starts searching from startFrom for conflict retries', () => {
    expect(nextUntitledNumber(['Untitled 1'], formatUntitled, 2)).toBe(2)
    expect(
      nextUntitledNumber(['Untitled 1', 'Untitled 2'], formatUntitled, 2),
    ).toBe(3)
    expect(nextUntitledNumber([], formatUntitled, 4)).toBe(4)
  })
})
