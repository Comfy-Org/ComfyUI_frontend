import { computed, onScopeDispose, readonly, ref } from 'vue'

import type {
  VoiceInputEvent,
  VoiceInputFailure,
  VoiceInputState,
} from '@/workbench/extensions/agent/utils/voiceInputState'
import {
  isVoiceInputBusy,
  reduceVoiceInput,
} from '@/workbench/extensions/agent/utils/voiceInputState'

const MAX_RECORDING_MS = 120_000
const MAX_CLIP_BYTES = 2 * 1024 * 1024
/** Stops early enough that the last chunk and the container trailer still fit. */
const STOP_RECORDING_BYTES = 1.8 * 1024 * 1024
const CHUNK_MS = 1_000
const AUDIO_BITS_PER_SECOND = 32_000
const RECORDER_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']

export type TranscriptionResult =
  | { ok: true; text: string }
  | { ok: false; reason: VoiceInputFailure }

/** The place in a draft a transcript was spoken for. */
interface VoiceInputTarget {
  /** False once the composer shows a different chat's draft. */
  isLive: () => boolean
  insert: (text: string) => void
  release: () => void
}

interface VoiceInputOptions {
  captureTarget: () => VoiceInputTarget | undefined
  transcribe: (clip: Blob, signal: AbortSignal) => Promise<TranscriptionResult>
}

interface Attempt {
  id: number
  target: VoiceInputTarget
  abort: AbortController
  chunks: Blob[]
  stream?: MediaStream
  recorder?: MediaRecorder
  stopTimer?: ReturnType<typeof setTimeout>
}

function recorderType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined
  return RECORDER_TYPES.find((type) => MediaRecorder.isTypeSupported(type))
}

export function isVoiceInputSupported(): boolean {
  // The property is missing on insecure origins.
  return 'mediaDevices' in navigator && recorderType() !== undefined
}

function microphoneFailure(error: unknown): VoiceInputFailure {
  return error instanceof DOMException &&
    (error.name === 'NotAllowedError' || error.name === 'SecurityError')
    ? 'permission-denied'
    : 'microphone-unavailable'
}

function stopTracks(stream: MediaStream | undefined): void {
  for (const track of stream?.getTracks() ?? []) track.stop()
}

export function useVoiceInput({
  captureTarget,
  transcribe,
}: VoiceInputOptions) {
  const state = ref<VoiceInputState>({ phase: 'idle' })
  const busy = computed(() => isVoiceInputBusy(state.value))
  const openAttempts = new Set<Attempt>()
  /** The attempt the composer shows; one left behind by a chat switch is not. */
  let shown: Attempt | undefined
  let lastAttemptId = 0

  function dispatch(event: VoiceInputEvent): void {
    state.value = reduceVoiceInput(state.value, event)
  }

  function stopCapture(attempt: Attempt): void {
    clearTimeout(attempt.stopTimer)
    if (attempt.recorder && attempt.recorder.state !== 'inactive')
      attempt.recorder.stop()
    stopTracks(attempt.stream)
  }

  function close(attempt: Attempt): void {
    attempt.abort.abort()
    stopCapture(attempt)
    attempt.chunks = []
    attempt.target.release()
    openAttempts.delete(attempt)
    if (shown === attempt) shown = undefined
  }

  function fail(attempt: Attempt, reason: VoiceInputFailure): void {
    dispatch(
      shown === attempt
        ? { type: 'failed', attempt: attempt.id, reason }
        : { type: 'backgroundFailed', reason },
    )
    close(attempt)
  }

  async function send(attempt: Attempt, mimeType: string): Promise<void> {
    const clip = new Blob(attempt.chunks, { type: mimeType.split(';', 1)[0] })
    attempt.chunks = []
    if (clip.size === 0) return fail(attempt, 'empty')
    if (clip.size > MAX_CLIP_BYTES) return fail(attempt, 'too-long')

    const result = await transcribe(clip, attempt.abort.signal)
    if (attempt.abort.signal.aborted) return
    if (!result.ok) return fail(attempt, result.reason)
    const text = result.text.replace(/\s+/g, ' ').trim()
    if (!text) return fail(attempt, 'empty')

    attempt.target.insert(text)
    dispatch({ type: 'released', attempt: attempt.id })
    close(attempt)
  }

  function record(attempt: Attempt, stream: MediaStream): boolean {
    const mimeType = recorderType()
    if (!mimeType) return false
    let recordedBytes = 0
    try {
      const recorder = new MediaRecorder(stream, {
        mimeType,
        audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
      })
      recorder.ondataavailable = ({ data }) => {
        if (attempt.abort.signal.aborted) return
        attempt.chunks.push(data)
        recordedBytes += data.size
        if (recordedBytes >= STOP_RECORDING_BYTES) finishAttempt(attempt)
      }
      recorder.onerror = () => {
        if (!attempt.abort.signal.aborted)
          fail(attempt, 'microphone-unavailable')
      }
      // Also fires by itself when the microphone is unplugged.
      recorder.onstop = () => {
        if (attempt.abort.signal.aborted) return
        finishAttempt(attempt)
        void send(attempt, mimeType)
      }
      recorder.start(CHUNK_MS)
      attempt.recorder = recorder
      return true
    } catch {
      return false
    }
  }

  async function start(): Promise<void> {
    if (busy.value) return
    const target = captureTarget()
    if (!target) return
    const attempt: Attempt = {
      id: ++lastAttemptId,
      target,
      abort: new AbortController(),
      chunks: [],
    }
    openAttempts.add(attempt)
    shown = attempt
    dispatch({ type: 'started', attempt: attempt.id })

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (error) {
      if (!attempt.abort.signal.aborted) fail(attempt, microphoneFailure(error))
      return
    }
    // The prompt can be answered after the user canceled or closed the panel.
    if (attempt.abort.signal.aborted) {
      stopTracks(stream)
      return
    }
    attempt.stream = stream
    if (!record(attempt, stream)) {
      fail(attempt, 'microphone-unavailable')
      return
    }
    attempt.stopTimer = setTimeout(
      () => finishAttempt(attempt),
      MAX_RECORDING_MS,
    )
    dispatch({ type: 'granted', attempt: attempt.id, startedAt: Date.now() })
  }

  function finishAttempt(attempt: Attempt): void {
    dispatch({ type: 'stopped', attempt: attempt.id })
    stopCapture(attempt)
  }

  function finish(): void {
    if (shown && state.value.phase === 'recording') finishAttempt(shown)
  }

  function cancel(): void {
    if (!shown) return
    dispatch({ type: 'released', attempt: shown.id })
    close(shown)
  }

  /**
   * Call when the composer may have moved to another draft. The microphone
   * never follows the user into a different chat, but a clip already being
   * transcribed still reaches the draft it was spoken into.
   */
  function syncTarget(): void {
    if (!shown || shown.target.isLive()) return
    if (state.value.phase !== 'transcribing') {
      cancel()
      return
    }
    dispatch({ type: 'released', attempt: shown.id })
    shown = undefined
  }

  onScopeDispose(() => {
    for (const attempt of openAttempts) close(attempt)
  })

  return {
    state: readonly(state),
    busy,
    start,
    finish,
    cancel,
    dismissError: () => dispatch({ type: 'dismissed' }),
    syncTarget,
  }
}
