import { describe, expect, it } from 'vitest'

import { classifyTurnWaitReason, isOwnLimitWait } from './turnWaitHint'

describe('turnWaitHint', () => {
  it.for([
    'turn_user_full',
    'user_inflight',
    'turn_queue_position',
    'queue_position',
    'queue_full',
  ])('classifies %s as ownLimit', (reason) => {
    expect(classifyTurnWaitReason(reason)).toBe('ownLimit')
    expect(isOwnLimitWait({ reason, position: 0, episode: 1 })).toBe(true)
  })

  it.for([
    'workspace_inflight',
    'fleet_capacity',
    'upstream_throttled',
    'turn_capacity_unavailable',
    'unknown_future_reason',
  ])('classifies %s as busy', (reason) => {
    expect(classifyTurnWaitReason(reason)).toBe('busy')
    expect(isOwnLimitWait({ reason, position: 0, episode: 1 })).toBe(false)
  })
})
