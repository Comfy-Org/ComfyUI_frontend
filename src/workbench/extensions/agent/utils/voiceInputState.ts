export type VoiceInputFailure =
  | 'permission-denied'
  | 'microphone-unavailable'
  | 'empty'
  | 'too-long'
  | 'limited'
  | 'unavailable'

export type VoiceInputState =
  | { phase: 'idle' }
  | { phase: 'requesting'; attempt: number }
  | { phase: 'recording'; attempt: number; startedAt: number }
  | { phase: 'transcribing'; attempt: number }
  | { phase: 'error'; reason: VoiceInputFailure }

export type VoiceInputEvent =
  | { type: 'started'; attempt: number }
  | { type: 'granted'; attempt: number; startedAt: number }
  | { type: 'stopped'; attempt: number }
  | { type: 'released'; attempt: number }
  | { type: 'failed'; attempt: number; reason: VoiceInputFailure }
  | { type: 'backgroundFailed'; reason: VoiceInputFailure }
  | { type: 'dismissed' }

export type BusyVoiceInputState = Extract<VoiceInputState, { attempt: number }>

export function isVoiceInputBusy(
  state: VoiceInputState,
): state is BusyVoiceInputState {
  return 'attempt' in state
}

export function reduceVoiceInput(
  state: VoiceInputState,
  event: VoiceInputEvent,
): VoiceInputState {
  switch (event.type) {
    case 'started':
      return isVoiceInputBusy(state)
        ? state
        : { phase: 'requesting', attempt: event.attempt }
    case 'backgroundFailed':
      return isVoiceInputBusy(state)
        ? state
        : { phase: 'error', reason: event.reason }
    case 'dismissed':
      return state.phase === 'error' ? { phase: 'idle' } : state
  }

  if (!isVoiceInputBusy(state) || state.attempt !== event.attempt) return state

  switch (event.type) {
    case 'granted':
      return state.phase === 'requesting'
        ? {
            phase: 'recording',
            attempt: event.attempt,
            startedAt: event.startedAt,
          }
        : state
    case 'stopped':
      return state.phase === 'recording'
        ? { phase: 'transcribing', attempt: event.attempt }
        : state
    case 'released':
      return { phase: 'idle' }
    case 'failed':
      return { phase: 'error', reason: event.reason }
  }
}
