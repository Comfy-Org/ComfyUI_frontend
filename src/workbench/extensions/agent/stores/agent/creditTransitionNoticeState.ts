export type CreditTransitionNoticePhase =
  | 'idle'
  | 'armed'
  | 'shown'
  | 'dismissed'

export type CreditTransitionNoticeState =
  | {
      identity: string
      scopedHasFunds: boolean
      phase: 'idle' | 'dismissed'
    }
  | {
      identity: string
      scopedHasFunds: false
      phase: 'armed' | 'shown'
    }

export type CreditTransitionNoticeEvent =
  | { type: 'scopedRead'; identity: string; scopedHasFunds: boolean }
  | { type: 'shown'; identity: string }
  | { type: 'dismissed'; identity: string }

function reduceScopedRead(
  state: CreditTransitionNoticeState | null,
  identity: string,
  scopedHasFunds: boolean,
): CreditTransitionNoticeState {
  if (state === null || state.identity !== identity || scopedHasFunds)
    return { identity, scopedHasFunds, phase: 'idle' }
  if (state.phase === 'dismissed')
    return state.scopedHasFunds === scopedHasFunds
      ? state
      : { ...state, scopedHasFunds }
  const phase = state.scopedHasFunds ? 'armed' : state.phase
  if (state.scopedHasFunds === scopedHasFunds && state.phase === phase)
    return state
  return { ...state, scopedHasFunds, phase }
}

export function reduceCreditTransitionNotice(
  state: CreditTransitionNoticeState | null,
  event: CreditTransitionNoticeEvent,
): CreditTransitionNoticeState | null {
  if (event.type === 'scopedRead')
    return reduceScopedRead(state, event.identity, event.scopedHasFunds)
  if (state === null || state.identity !== event.identity) return state
  switch (event.type) {
    case 'shown':
      return state.phase === 'armed' ? { ...state, phase: 'shown' } : state
    case 'dismissed':
      return state.phase === 'armed' || state.phase === 'shown'
        ? { ...state, phase: 'dismissed' }
        : state
    default:
      event satisfies never
      return state
  }
}

export function isCreditTransitionNoticeShown(
  state: CreditTransitionNoticeState | null,
  identity: string,
): boolean {
  if (state === null || state.identity !== identity) return false
  return state.phase === 'armed' || state.phase === 'shown'
}

/**
 * True when `identity`'s first observed scoped-funds read was `false`: a
 * grant never held, not one that transitioned from held to exhausted.
 */
export function isInitialNoGrant(
  state: CreditTransitionNoticeState | null,
  identity: string,
): boolean {
  return (
    state !== null &&
    state.identity === identity &&
    state.phase === 'idle' &&
    !state.scopedHasFunds
  )
}
