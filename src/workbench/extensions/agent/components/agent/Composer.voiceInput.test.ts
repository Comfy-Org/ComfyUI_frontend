import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { i18n } from '@/i18n'
import { consultEscapeOverride } from '@/platform/keybindings/escapeOverride'
import { api } from '@/scripts/api'
import {
  installFakeMicrophone,
  settle,
} from '@/workbench/extensions/agent/composables/agent/voiceInputTestSetup'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'

import Composer from './Composer.vue'
import { setupInlinePromptEditorDom } from './composer/inlinePromptEditorTestSetup'

setupInlinePromptEditorDom()

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/platform/auth/agentAuth'))

const fetchApi = vi.mocked(api.fetchApi)
let microphone: ReturnType<typeof installFakeMicrophone>
let respond: (response: Response) => void

beforeEach(() => {
  microphone = installFakeMicrophone()
  vi.mocked(useFeatureFlags().flags).agentVoiceInputEnabled = true
  fetchApi.mockImplementation((route) =>
    route === '/agent/transcriptions'
      ? new Promise((resolve) => {
          respond = resolve
        })
      : Promise.resolve(new Response('{}', { status: 404 })),
  )
  return () => microphone.uninstall()
})

function transcript(text: string): Response {
  return Response.json({ text })
}

function setup(props: { streaming?: boolean } = {}) {
  const store = useAgentComposerStore()
  store.activateDraft('chat-a')
  const view = render(Composer, {
    props: { hasWorkflowTarget: true, ...props },
    global: { plugins: [i18n] },
  })
  const user = userEvent.setup()
  return {
    ...view,
    store,
    user,
    async record() {
      await user.click(screen.getByLabelText('Speak your message'))
      await screen.findByLabelText('Use this recording')
      microphone.recorder().emit(new Blob(['speech']))
    },
    async finish() {
      await user.click(screen.getByLabelText('Use this recording'))
      await settle()
    },
    async answer(response: Response) {
      respond(response)
      await settle()
      await nextTick()
    },
  }
}

describe('Composer voice input', () => {
  it('offers no microphone while the flag is off', () => {
    vi.mocked(useFeatureFlags().flags).agentVoiceInputEnabled = false
    setup()
    expect(
      screen.queryByLabelText('Speak your message'),
    ).not.toBeInTheDocument()
  })

  it('puts the transcript in the draft without sending it', async () => {
    const { store, record, finish, answer, emitted } = setup()
    store.setText('Hello')
    await nextTick()
    await record()
    expect(screen.getByRole('timer')).toHaveTextContent('0:00')
    await finish()
    expect(screen.getByTestId('composer-voice-status')).toHaveTextContent(
      'Turning speech into text…',
    )

    await answer(transcript('make it warmer'))
    expect(store.draft).toContain('make it warmer')
    expect(store.draft).toContain('Hello')
    expect(emitted('send')).toBeUndefined()
    expect(screen.getByTestId('composer-voice-status')).toHaveTextContent(
      'Text added. Review it, then send.',
    )
    expect(screen.getByRole('textbox')).toHaveFocus()
  })

  it('keeps reference chips added while speaking', async () => {
    const { store, record, finish, answer } = setup()
    await record()
    store.setWorkflowReferences([{ id: 'w', name: 'Flow', textOffset: 0 }])
    await nextTick()
    await finish()
    await answer(transcript('use'))
    expect(store.prompt.references).toHaveLength(1)
    expect(store.draft).toContain('use')
  })

  it('holds Enter while recording and transcribing', async () => {
    const { store, user, record, finish, emitted } = setup()
    store.setText('Hello')
    await nextTick()
    await record()
    await user.type(screen.getByRole('textbox'), '{Enter}')
    await finish()
    await user.type(screen.getByRole('textbox'), '{Enter}')
    expect(emitted('send')).toBeUndefined()
  })

  it('cancels the recording on Escape before it stops a running turn', async () => {
    const { user, record, emitted } = setup({ streaming: true })
    await record()
    await user.keyboard('{Escape}')
    expect(microphone.isLive()).toBe(false)
    expect(emitted('stop')).toBeUndefined()

    await user.type(screen.getByRole('textbox'), '{Escape}')
    expect(emitted('stop')).toEqual([['escape']])
  })

  it('cancels the recording when Escape reaches the page with nothing focused', async () => {
    const { user, record, emitted } = setup({ streaming: true })
    await record()
    await user.click(document.body)
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
    })
    expect(consultEscapeOverride(escape)).toBe(true)
    expect(microphone.isLive()).toBe(false)
    expect(emitted('stop')).toBeUndefined()
  })

  it('delivers a late transcript to the chat it was spoken into', async () => {
    const { store, record, finish, answer } = setup()
    await record()
    await finish()
    store.activateDraft('chat-b')
    await nextTick()
    await answer(transcript('for chat a'))
    expect(store.draft).toBe('')
    store.activateDraft('chat-a')
    expect(store.draft).toBe('for chat a')
  })

  it('delivers a late transcript after the composer is unmounted', async () => {
    const { store, record, finish, answer, unmount } = setup()
    store.setText('Please')
    await nextTick()
    await record()
    await finish()
    unmount()
    await answer(transcript('make it warmer'))
    expect(store.draft).toBe('Please make it warmer')
  })

  it('stops the microphone and uploads nothing when unmounted mid-recording', async () => {
    const { record, unmount } = setup()
    await record()
    unmount()
    await settle()
    expect(microphone.isLive()).toBe(false)
    expect(fetchApi).not.toHaveBeenCalledWith(
      '/agent/transcriptions',
      expect.anything(),
    )
  })

  it('reports an unexpected failure by status, without its cause', async () => {
    const { record, finish, answer } = setup()
    await record()
    await finish()
    await answer(new Response('{}', { status: 503 }))
    expect(vi.mocked(reportError).mock.calls).toEqual([
      [
        new Error('Agent voice transcription failed'),
        {
          surface: 'agent',
          errorType: 'agent_voice_transcription_failed',
          tags: { status: 503 },
          level: 'warning',
        },
      ],
    ])
  })

  it.for([
    [400, "We didn't hear anything. Try again.", 0],
    [413, 'That recording is too long. Try a shorter one.', 0],
    [
      429,
      "Voice input isn't available right now. Wait a moment and try again. You may have reached today's limit.",
      0,
    ],
    [503, "Couldn't turn that into text. Try again, or type your message.", 1],
  ] as const)(
    'explains a %i and allows another try',
    async ([status, text, reports]) => {
      const { user, record, finish, answer } = setup()
      await record()
      await finish()
      await answer(new Response('{}', { status }))
      expect(screen.getByRole('alert')).toHaveTextContent(text)
      expect(reportError).toHaveBeenCalledTimes(reports)
      await user.click(screen.getByLabelText('Dismiss'))
      await waitFor(() =>
        expect(screen.queryByRole('alert')).not.toBeInTheDocument(),
      )
      expect(screen.getByLabelText('Speak your message')).toBeEnabled()
    },
  )
})
