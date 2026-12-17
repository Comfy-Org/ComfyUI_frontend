import { describe, expect, it } from 'vitest'

import {
  isMirroredAgentFrame,
  withAgentStatus,
  withoutAgentFeature
} from './agentWsPolicy'

describe(withAgentStatus, () => {
  it('replaces only the agent feature', () => {
    const features = {
      api_version: '1.0.0',
      agent: { state: 'failed', reason: 'startup failed' }
    }

    expect(withAgentStatus(features, { state: 'ready' })).toEqual({
      api_version: '1.0.0',
      agent: { state: 'ready' }
    })
    expect(features.agent).toEqual({
      state: 'failed',
      reason: 'startup failed'
    })
  })
})

describe(withoutAgentFeature, () => {
  it('drops the agent feature and keeps the rest', () => {
    expect(
      withoutAgentFeature({ api_version: '1.0.0', agent: { state: 'ready' } })
    ).toEqual({ api_version: '1.0.0' })
  })
})

describe(isMirroredAgentFrame, () => {
  it.for(['agent_message_delta', 'agent_tool_call', 'agent_ask'])(
    'treats %s as a mirrored Agent frame',
    (type) => {
      expect(isMirroredAgentFrame(type)).toBe(true)
    }
  )

  it.for(['agent', 'billing_status', 'my_agent_event'])(
    'does not treat %s as a mirrored Agent frame',
    (type) => {
      expect(isMirroredAgentFrame(type)).toBe(false)
    }
  )
})
