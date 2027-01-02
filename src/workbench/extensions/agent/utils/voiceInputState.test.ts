import { describe, expect, it } from 'vitest'

import type { VoiceInputEvent, VoiceInputState } from './voiceInputState'
import { reduceVoiceInput } from './voiceInputState'

const idle: VoiceInputState = { phase: 'idle' }
const requesting: VoiceInputState = { phase: 'requesting', attempt: 1 }
const recording: VoiceInputState = {
  phase: 'recording',
  attempt: 1,
  startedAt: 10,
}
const transcribing: VoiceInputState = { phase: 'transcribing', attempt: 1 }
const error: VoiceInputState = { phase: 'error', reason: 'empty' }

describe('reduceVoiceInput', () => {
  it.for<[VoiceInputState, VoiceInputEvent, VoiceInputState]>([
    [idle, { type: 'started', attempt: 1 }, requesting],
    [error, { type: 'started', attempt: 1 }, requesting],
    [requesting, { type: 'granted', attempt: 1, startedAt: 10 }, recording],
    [recording, { type: 'stopped', attempt: 1 }, transcribing],
    [transcribing, { type: 'released', attempt: 1 }, idle],
    [recording, { type: 'released', attempt: 1 }, idle],
    [transcribing, { type: 'failed', attempt: 1, reason: 'empty' }, error],
    [idle, { type: 'backgroundFailed', reason: 'empty' }, error],
    [error, { type: 'dismissed' }, idle],
  ])('moves %o on %o to %o', ([state, event, next]) => {
    expect(reduceVoiceInput(state, event)).toEqual(next)
  })

  it.for<[VoiceInputState, VoiceInputEvent]>([
    [recording, { type: 'started', attempt: 2 }],
    [requesting, { type: 'stopped', attempt: 1 }],
    [transcribing, { type: 'granted', attempt: 1, startedAt: 99 }],
    [transcribing, { type: 'stopped', attempt: 1 }],
    [recording, { type: 'released', attempt: 2 }],
    [recording, { type: 'failed', attempt: 2, reason: 'unavailable' }],
    [recording, { type: 'backgroundFailed', reason: 'unavailable' }],
    [recording, { type: 'dismissed' }],
    [idle, { type: 'granted', attempt: 1, startedAt: 10 }],
    [error, { type: 'released', attempt: 1 }],
  ])('leaves %o alone on %o', ([state, event]) => {
    expect(reduceVoiceInput(state, event)).toBe(state)
  })
})
