import { describe, expect, it } from 'vitest'

import { agentSocketPolicy } from './agentWsPolicy'

describe('agentSocketPolicy', () => {
  it('maps agent_status onto the agent feature', () => {
    expect(agentSocketPolicy.statusFeatures).toEqual({ agent_status: 'agent' })
  })

  it('scopes the agent feature to the socket identity', () => {
    expect(agentSocketPolicy.identityFeatures).toEqual(['agent'])
  })

  it.for(['agent_message_delta', 'agent_tool_call', 'agent_ask'])(
    'treats %s as a mirrored Agent frame',
    (type) => {
      expect(agentSocketPolicy.isMirroredFrame(type)).toBe(true)
    }
  )

  it.for(['agent', 'billing_status', 'my_agent_event'])(
    'does not treat %s as a mirrored Agent frame',
    (type) => {
      expect(agentSocketPolicy.isMirroredFrame(type)).toBe(false)
    }
  )
})
