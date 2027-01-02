import { reportError } from '@comfyorg/telemetry/reportError'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  AgentApiError,
  createAgentRestClient,
} from '@/workbench/extensions/agent/services/agent/agentRestClient'
import type { PromptEditor } from '@/workbench/extensions/agent/types/promptEditor'
import type { VoiceInputFailure } from '@/workbench/extensions/agent/utils/voiceInputState'

import type { TranscriptionResult } from './useVoiceInput'
import { isVoiceInputSupported, useVoiceInput } from './useVoiceInput'

interface ComposerVoiceInputOptions {
  editor: () => PromptEditor | null
  captureDictation: () => {
    isLive: () => boolean
    insert: (text: string, insertInEditor: () => boolean) => void
    release: () => void
  }
  /** Changes whenever the composer swaps its draft out from under the editor. */
  promptEpoch: () => number
}

const ERROR_KEYS = {
  'permission-denied': 'agent.voice.errors.permissionDenied',
  'microphone-unavailable': 'agent.voice.errors.microphoneUnavailable',
  empty: 'agent.voice.errors.empty',
  'too-long': 'agent.voice.errors.tooLong',
  limited: 'agent.voice.errors.limited',
  unavailable: 'agent.voice.errors.unavailable',
} as const satisfies Record<VoiceInputFailure, string>

const STATUS_FAILURES: Partial<Record<number, VoiceInputFailure>> = {
  400: 'empty',
  413: 'too-long',
  429: 'limited',
}

function transcriptionFailure(cause: unknown): VoiceInputFailure {
  const status = cause instanceof AgentApiError ? cause.status : undefined
  const expected = status === undefined ? undefined : STATUS_FAILURES[status]
  if (expected) return expected
  // The cause stays out of the report: a parse error can quote the transcript.
  reportError(new Error('Agent voice transcription failed'), {
    surface: 'agent',
    errorType: 'agent_voice_transcription_failed',
    tags: { status },
    level: 'warning',
  })
  return 'unavailable'
}

export function useComposerVoiceInput(options: ComposerVoiceInputOptions) {
  const { t } = useI18n()
  const rest = createAgentRestClient()
  const inserted = ref(false)

  async function transcribe(
    clip: Blob,
    signal: AbortSignal,
  ): Promise<TranscriptionResult> {
    const result = await rest.transcribeAudio(clip, signal)
    if (result.ok) return { ok: true, text: result.value.text }
    if (signal.aborted) return { ok: false, reason: 'unavailable' }
    return { ok: false, reason: transcriptionFailure(result.cause) }
  }

  const voice = useVoiceInput({
    transcribe,
    captureTarget: () => {
      const place = options.editor()?.captureInsertion()
      if (!place) return undefined
      const draft = options.captureDictation()
      return {
        isLive: draft.isLive,
        insert(text) {
          const live = draft.isLive()
          draft.insert(text, () => place.insertDictation(text))
          inserted.value = live
        },
        release() {
          place.cancel()
          draft.release()
        },
      }
    },
  })

  watch(options.promptEpoch, voice.syncTarget, { flush: 'sync' })
  watch(voice.busy, (busy) => {
    if (busy) inserted.value = false
  })

  const errorMessage = computed(() =>
    voice.state.value.phase === 'error'
      ? t(ERROR_KEYS[voice.state.value.reason])
      : undefined,
  )

  return {
    ...voice,
    supported: isVoiceInputSupported(),
    inserted,
    errorMessage,
  }
}
