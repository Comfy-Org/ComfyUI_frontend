import { describe, expect, it } from 'vitest'

import { parseWorkflowTimestamp } from './projectWorkflowRegistry'

describe('parseWorkflowTimestamp', () => {
  it('sorts a missing or malformed timestamp behind valid saved workflows', () => {
    expect(parseWorkflowTimestamp('')).toBe(0)
    expect(parseWorkflowTimestamp('not-a-date')).toBe(0)
    expect(parseWorkflowTimestamp('2026-12-24T00:00:00Z')).toBe(
      Date.parse('2026-12-24T00:00:00Z'),
    )
  })
})
