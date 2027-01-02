import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope } from 'vue'

import type { TranscriptionResult } from './useVoiceInput'
import { isVoiceInputSupported, useVoiceInput } from './useVoiceInput'
import { installFakeMicrophone, settle } from './voiceInputTestSetup'

const SPEECH = new Blob(['speech'])

let microphone: ReturnType<typeof installFakeMicrophone>

beforeEach(() => {
  microphone = installFakeMicrophone()
  return () => microphone.uninstall()
})

function setup() {
  const inserted: string[] = []
  const clips: { clip: Blob; signal: AbortSignal }[] = []
  let respond: (result: TranscriptionResult) => void = () => {}
  let live = true
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const voice = scope.run(() =>
    useVoiceInput({
      captureTarget: () => ({
        isLive: () => live,
        insert: (text) => inserted.push(text),
        release: () => {},
      }),
      transcribe: (clip, signal) => {
        clips.push({ clip, signal })
        return new Promise((resolve) => {
          respond = resolve
        })
      },
    }),
  )!

  return {
    voice,
    scope,
    inserted,
    clips,
    phase: () => voice.state.value.phase,
    async speak() {
      await voice.start()
      microphone.recorder().emit(SPEECH)
    },
    async respond(result: TranscriptionResult) {
      respond(result)
      await settle()
    },
    leaveChat() {
      live = false
      voice.syncTarget()
    },
  }
}

describe('useVoiceInput', () => {
  it('records, transcribes and inserts once, with the microphone off while transcribing', async () => {
    const { voice, speak, respond, phase, clips, inserted } = setup()
    await speak()
    expect(phase()).toBe('recording')
    expect(microphone.isLive()).toBe(true)

    voice.finish()
    expect(phase()).toBe('transcribing')
    expect(microphone.isLive()).toBe(false)
    await settle()
    expect(clips).toHaveLength(1)
    expect(clips[0].clip.type).toBe('audio/webm')

    await respond({ ok: true, text: '  make it\nwarmer ' })
    expect(inserted).toEqual(['make it warmer'])
    expect(phase()).toBe('idle')
  })

  it('turns a microphone granted after canceling straight back off', async () => {
    const answer = microphone.holdPrompt()
    const { voice, phase } = setup()
    const started = voice.start()
    voice.cancel()
    answer()
    await started
    expect(microphone.getUserMedia).toHaveBeenCalledOnce()
    expect(microphone.isLive()).toBe(false)
    expect(microphone.recorderCount()).toBe(0)
    expect(phase()).toBe('idle')
  })

  it('turns a microphone granted after the panel closed straight back off', async () => {
    const answer = microphone.holdPrompt()
    const { voice, scope } = setup()
    const started = voice.start()
    scope.stop()
    answer()
    await started
    expect(microphone.isLive()).toBe(false)
  })

  it('uploads nothing when a recording is canceled', async () => {
    const { voice, speak, clips, phase } = setup()
    await speak()
    voice.cancel()
    await settle()
    expect(clips).toHaveLength(0)
    expect(microphone.isLive()).toBe(false)
    expect(phase()).toBe('idle')
  })

  it('ignores a canceled transcript that arrives during the next recording', async () => {
    const { voice, speak, respond, clips, inserted, phase } = setup()
    await speak()
    voice.finish()
    await settle()
    voice.cancel()
    expect(clips[0].signal.aborted).toBe(true)

    await speak()
    await respond({ ok: true, text: 'stale' })
    expect(inserted).toEqual([])
    expect(phase()).toBe('recording')
  })

  it('keeps an upload alive when the composer goes away', async () => {
    const { voice, speak, scope, clips } = setup()
    await speak()
    voice.finish()
    await settle()
    scope.stop()
    expect(clips[0].signal.aborted).toBe(false)
  })

  it('cancels a recording when the user leaves the chat', async () => {
    const { speak, leaveChat, clips, phase } = setup()
    await speak()
    leaveChat()
    await settle()
    expect(microphone.isLive()).toBe(false)
    expect(clips).toHaveLength(0)
    expect(phase()).toBe('idle')
  })

  it('frees the composer but still delivers a clip already transcribing when the user leaves the chat', async () => {
    const { voice, speak, leaveChat, respond, inserted, phase } = setup()
    await speak()
    voice.finish()
    await settle()
    leaveChat()
    expect(phase()).toBe('idle')
    await respond({ ok: true, text: 'warmer' })
    expect(inserted).toEqual(['warmer'])
  })

  it('stops by itself after two minutes and keeps what was said', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    const { speak, clips, phase } = setup()
    await speak()
    await vi.advanceTimersByTimeAsync(119_999)
    expect(phase()).toBe('recording')
    await vi.advanceTimersByTimeAsync(1)
    expect(phase()).toBe('transcribing')
    expect(clips).toHaveLength(1)
  })

  it('stops before the clip outgrows the upload limit', async () => {
    const { speak, phase, clips } = setup()
    await speak()
    microphone.recorder().emit(new Blob([new Uint8Array(1.9 * 1024 * 1024)]))
    expect(phase()).toBe('transcribing')
    await settle()
    expect(clips[0].clip.size).toBeLessThanOrEqual(2 * 1024 * 1024)
  })

  it('transcribes what it has when the microphone is unplugged', async () => {
    const { speak, clips, phase } = setup()
    await speak()
    microphone.recorder().stop()
    await settle()
    expect(phase()).toBe('transcribing')
    expect(clips).toHaveLength(1)
  })

  it.for([
    ['NotAllowedError', 'permission-denied'],
    ['NotFoundError', 'microphone-unavailable'],
    ['NotReadableError', 'microphone-unavailable'],
  ] as const)('reports %s as %s', async ([name, reason]) => {
    microphone.getUserMedia.mockRejectedValue(new DOMException('', name))
    const { voice } = setup()
    await voice.start()
    expect(voice.state.value).toEqual({ phase: 'error', reason })
  })

  it('reports silence instead of inserting nothing', async () => {
    const { voice, speak, respond, inserted } = setup()
    await speak()
    voice.finish()
    await settle()
    await respond({ ok: true, text: ' ' })
    expect(inserted).toEqual([])
    expect(voice.state.value).toEqual({ phase: 'error', reason: 'empty' })
  })
})

describe('isVoiceInputSupported', () => {
  it('is false without a microphone API, as on an insecure origin', () => {
    expect(isVoiceInputSupported()).toBe(true)
    microphone.uninstall()
    expect(isVoiceInputSupported()).toBe(false)
  })
})
