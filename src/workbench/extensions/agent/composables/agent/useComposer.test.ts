import { assert, describe, expect, it, vi } from 'vitest'

import { useTelemetry } from '@comfyorg/telemetry'

import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import type { AgentStarterPromptAttribution } from '@/workbench/extensions/agent/utils/starterPrompts'
import { starterPromptAttribution } from '@/workbench/extensions/agent/utils/starterPrompts'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import { useComposer } from './useComposer'

vi.mock(import('@comfyorg/telemetry'))
const telemetryProvider = useTelemetry()
assert.exists(telemetryProvider)
const telemetry = vi.mocked(telemetryProvider)

const CHIP: AgentStarterPromptAttribution = {
  promptId: 'slot_2',
  promptIndex: 1,
  promptCount: 5,
  visiblePromptCount: 3,
  promptTextHash: 'deadbeef',
  locale: 'en',
}

function setup(running = false) {
  const onSend =
    vi.fn<(text: string, attachments: ComposerAttachment[]) => void>()
  const onStop = vi.fn()
  const composer = useComposer({
    onSend,
    onStop,
    isRunning: () => running,
  })
  return { composer, onSend, onStop }
}

describe('useComposer', () => {
  it('requests submission with trimmed text while retaining the editable draft', () => {
    const { composer, onSend } = setup()
    const attachment: ComposerAttachment = {
      id: 'a1',
      name: 'cat.png',
      ref: 'uploaded_cat.png',
    }
    composer.setText('  make a cat  ')
    composer.addAttachment(attachment)

    composer.submit()

    expect(onSend).toHaveBeenCalledWith('make a cat', [attachment])
    expect(composer.draft.value).toBe('  make a cat  ')
    expect(composer.attachments.value).toEqual([attachment])
  })

  it('blocks send while any attachment is uploading, unblocks on settle', () => {
    const { composer, onSend } = setup()
    composer.setText('wire it in')
    composer.addAttachment({
      id: 'u1',
      name: 'cat.png',
      ref: '',
      uploading: true,
    })

    expect(composer.canSend.value).toBe(false)
    composer.submit()
    expect(onSend).not.toHaveBeenCalled()

    composer.updateAttachment('u1', {
      ref: 'uploaded_cat.png',
      uploading: false,
    })
    expect(composer.canSend.value).toBe(true)
  })

  it('revokes a dismissed blob preview but never a submitted one', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const { composer } = setup()
    composer.addAttachment({
      id: 'a1',
      name: 'a.png',
      ref: 'r1',
      previewUrl: 'blob:a',
    })
    composer.removeAttachment('a1')
    expect(revoke).toHaveBeenCalledWith('blob:a')

    revoke.mockClear()
    composer.setText('send it')
    composer.addAttachment({
      id: 'a2',
      name: 'b.png',
      ref: 'r2',
      previewUrl: 'blob:b',
    })
    composer.submit()
    expect(revoke).not.toHaveBeenCalled()
    revoke.mockRestore()
  })

  it('allows an attachment-only send with empty text', () => {
    const { composer, onSend } = setup()
    composer.addAttachment({ id: 'a1', name: 'cat.png', ref: 'r' })

    expect(composer.canSend.value).toBe(true)
    composer.submit()

    expect(onSend).toHaveBeenCalledWith('', [
      { id: 'a1', name: 'cat.png', ref: 'r' },
    ])
  })

  it('does not send when there is neither text nor an attachment', () => {
    const { composer, onSend } = setup()
    composer.setText('   ')

    expect(composer.canSend.value).toBe(false)
    composer.submit()

    expect(onSend).not.toHaveBeenCalled()
  })

  it('sends a follow-up while running when the draft can send', () => {
    const { composer, onSend, onStop } = setup(true)
    composer.setText('queue this')

    composer.submit()

    expect(onSend).toHaveBeenCalledWith('queue this', [])
    expect(onStop).not.toHaveBeenCalled()
  })

  it('routes submit to stop while running when the draft cannot send', () => {
    const { composer, onSend, onStop } = setup(true)

    composer.submit()

    expect(onStop).toHaveBeenCalledOnce()
    expect(onSend).not.toHaveBeenCalled()
  })

  it('insert appends to the draft without sending', () => {
    const { composer, onSend } = setup()
    composer.insert('first', CHIP)
    composer.insert('second', CHIP)

    expect(composer.draft.value).toBe('first second')
    expect(onSend).not.toHaveBeenCalled()
  })

  it('attributes an inserted starter-prompt chip to the suggestion origin', () => {
    const { composer } = setup()
    const store = useAgentComposerStore()
    expect(store.promptOrigin).toBe('typed')

    composer.insert('Upscale this image', CHIP)

    expect(store.promptOrigin).toBe('suggestion')
  })

  it('preserves an unidentified suggestion insert without reporting a click', () => {
    const { composer } = setup()
    const store = useAgentComposerStore()

    composer.insert('Try a different workflow')

    expect(composer.draft.value).toBe('Try a different workflow')
    expect(store.promptOrigin).toBe('suggestion')
    expect(store.starterPrompt).toBeNull()
    expect(telemetry.trackAgentStarterPromptClicked).not.toHaveBeenCalled()
  })

  it('reports one starter prompt click per identified insert', () => {
    const { composer } = setup()
    const store = useAgentComposerStore()

    composer.insert('List my saved workflows', { ...CHIP, locale: 'zh' })

    expect(telemetry.trackAgentStarterPromptClicked).toHaveBeenCalledTimes(1)
    expect(telemetry.trackAgentStarterPromptClicked).toHaveBeenCalledWith({
      prompt_id: 'slot_2',
      prompt_index: 1,
      prompt_count: 5,
      // Both counts travel, so a narrow panel is distinguishable from a
      // shrunken set rather than overwriting it.
      visible_prompt_count: 3,
      prompt_text_hash: 'deadbeef',
      locale: 'zh',
      click_id: expect.any(String),
      draft_was_empty: true,
    })
    // The id on the event is the id the send will be attributed with.
    const [[event]] = telemetry.trackAgentStarterPromptClicked.mock.calls
    expect(store.starterPrompt).toEqual({
      id: 'slot_2',
      clickId: event.click_id,
    })
  })

  it('marks a second click as landing on a draft that was not empty', () => {
    const { composer } = setup()

    composer.insert('List my saved workflows', CHIP)
    composer.insert('Explain the selected node', {
      ...CHIP,
      promptId: 'slot_4',
      promptIndex: 3,
    })

    const calls = telemetry.trackAgentStarterPromptClicked.mock.calls
    expect(calls.map(([event]) => event.draft_was_empty)).toEqual([true, false])
    expect(calls[0][0].click_id).not.toBe(calls[1][0].click_id)
    // Appending means the last chip owns the draft, and the text is a mix.
    expect(composer.draft.value).toBe(
      'List my saved workflows Explain the selected node',
    )
  })

  it('omits the retired experiment property from static prompt clicks', () => {
    const { composer } = setup()

    composer.insert(
      'QA treatment',
      starterPromptAttribution('QA treatment', 1, 5, 'en'),
    )

    const [[event]] = telemetry.trackAgentStarterPromptClicked.mock.calls
    expect(event).not.toHaveProperty('$feature/agent-starter-prompt-set')
    expect(useAgentComposerStore().starterPrompt).toEqual({
      id: 'slot_2',
      clickId: event.click_id,
    })
  })

  it('treats a whitespace-only draft as empty for clean prompt attribution', () => {
    const { composer } = setup()
    composer.setText('    ')

    composer.insert('List my saved workflows', CHIP)

    expect(telemetry.trackAgentStarterPromptClicked).toHaveBeenCalledWith(
      expect.objectContaining({ draft_was_empty: true }),
    )
  })

  it('treats an attachment-only draft as non-empty for prompt attribution', () => {
    const { composer } = setup()
    composer.addAttachment({ id: 'a1', name: 'cat.png', ref: 'r' })

    composer.insert('List my saved workflows', CHIP)

    expect(telemetry.trackAgentStarterPromptClicked).toHaveBeenCalledWith(
      expect.objectContaining({ draft_was_empty: false }),
    )
  })

  it('a recreated composer rehydrates the pending draft and attachments', () => {
    const first = setup().composer
    first.setText('still here')
    first.addAttachment({ id: 'a1', name: 'cat.png', ref: 'r' })

    const { composer: second, onSend } = setup()
    expect(second.draft.value).toBe('still here')
    expect(second.attachments.value.map((a) => a.id)).toEqual(['a1'])

    second.submit()
    expect(onSend).toHaveBeenCalledWith('still here', [
      { id: 'a1', name: 'cat.png', ref: 'r' },
    ])
    expect(first.draft.value).toBe('still here')
    expect(first.attachments.value.map((attachment) => attachment.id)).toEqual([
      'a1',
    ])
  })

  it('allows sending with only an attached error context', () => {
    const { composer, onSend } = setup()

    composer.setErrorContext({
      scope: 'card',
      count: 1,
      label: 'Execution failed',
      severity: 'error',
      problems: [{ category: 'execution_failure', message: 'boom' }],
    })

    expect(composer.errorContext.value).not.toBeNull()
    expect(composer.canSend.value).toBe(true)
    composer.submit()
    expect(onSend).toHaveBeenCalledWith('', [])
  })

  it('clearing the error context blocks an otherwise empty send', () => {
    const { composer } = setup()
    composer.setErrorContext({
      scope: 'card',
      count: 1,
      label: 'Execution failed',
      severity: 'error',
      problems: [{ category: 'execution_failure', message: 'boom' }],
    })

    composer.clearErrorContext()

    expect(composer.errorContext.value).toBeNull()
    expect(composer.canSend.value).toBe(false)
  })

  it('removeAttachment drops the matching staged attachment', () => {
    const { composer } = setup()
    composer.addAttachment({ id: 'a1', name: 'a.png', ref: 'ra' })
    composer.addAttachment({ id: 'a2', name: 'b.png', ref: 'rb' })

    composer.removeAttachment('a1')

    expect(composer.attachments.value.map((a) => a.id)).toEqual(['a2'])
  })

  describe('a draft restored after a refused send', () => {
    function restoredAfterRefusal() {
      const { composer, onSend } = setup()
      composer.setText('make a red fox')
      useAgentComposerStore().markRejectedDraft()
      return { composer, onSend }
    }

    it('refuses the keyboard intent until it changes', () => {
      const { composer, onSend } = restoredAfterRefusal()

      composer.submit('keyboard')

      expect(onSend).not.toHaveBeenCalled()
      expect(composer.draft.value).toBe('make a red fox')
    })

    it('still retries on the explicit Send intent', () => {
      const { composer, onSend } = restoredAfterRefusal()

      composer.submit('explicit')

      expect(onSend).toHaveBeenCalledWith('make a red fox', [])
    })

    it('defaults an unspecified intent to explicit, so Send cannot regress', () => {
      const { composer, onSend } = restoredAfterRefusal()

      composer.submit()

      expect(onSend).toHaveBeenCalledWith('make a red fox', [])
    })

    it('re-arms the keyboard intent once the text changes', () => {
      const { composer, onSend } = restoredAfterRefusal()

      composer.setText('make a red fox at dusk')
      composer.submit('keyboard')

      expect(onSend).toHaveBeenCalledWith('make a red fox at dusk', [])
    })

    it('re-arms the keyboard intent once the attachments change', () => {
      const { composer, onSend } = restoredAfterRefusal()

      composer.addAttachment({ id: 'a1', name: 'fox.png', ref: 'rfox' })
      composer.submit('keyboard')

      expect(onSend).toHaveBeenCalledWith('make a red fox', [
        { id: 'a1', name: 'fox.png', ref: 'rfox' },
      ])
    })

    it('re-arms the keyboard intent when a reference moves within unchanged text', () => {
      const store = useAgentComposerStore()
      const text = 'render this and then stop'
      const reference = {
        id: 'wf-1',
        name: 'Fox',
        textOffset: 12,
      }
      store.restorePrompt({
        text,
        references: [{ ...reference, kind: 'workflow' as const }],
      })
      store.markRejectedDraft()
      const { composer, onSend } = setup()

      store.restorePrompt({
        text,
        references: [
          { ...reference, kind: 'workflow' as const, textOffset: 4 },
        ],
      })
      composer.submit('keyboard')

      expect(onSend).toHaveBeenCalled()
    })
  })
})
