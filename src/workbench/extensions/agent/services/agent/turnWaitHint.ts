import type { TurnWaitHint } from './agentMessageParts'

export type TurnWaitKind = 'ownLimit' | 'busy'

const OWN_LIMIT_WAIT_REASONS: ReadonlySet<string> = new Set([
  'turn_user_full',
  'user_inflight',
  'turn_queue_position',
  'queue_position',
  'queue_full',
])

export function classifyTurnWaitReason(reason: string): TurnWaitKind {
  return OWN_LIMIT_WAIT_REASONS.has(reason) ? 'ownLimit' : 'busy'
}

export function isOwnLimitWait(waitHint: TurnWaitHint): boolean {
  return classifyTurnWaitReason(waitHint.reason) === 'ownLimit'
}
