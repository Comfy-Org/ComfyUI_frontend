import { describe, expect, it } from 'vitest'

import {
  AGENT_LOW_ALLOWANCE_CENTS,
  isAgentAllowanceLow,
} from './agentLowAllowance'

describe('isAgentAllowanceLow', () => {
  it('is low when less than one typical turn is left', () => {
    expect(isAgentAllowanceLow(AGENT_LOW_ALLOWANCE_CENTS - 0.5)).toBe(true)
    expect(isAgentAllowanceLow(1)).toBe(true)
  })

  it('is not low with a typical turn or more left', () => {
    expect(isAgentAllowanceLow(AGENT_LOW_ALLOWANCE_CENTS)).toBe(false)
    expect(isAgentAllowanceLow(70)).toBe(false)
  })

  it('leaves exhausted and unreported pots to other surfaces', () => {
    expect(isAgentAllowanceLow(0)).toBe(false)
    expect(isAgentAllowanceLow(undefined)).toBe(false)
  })
})
