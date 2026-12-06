import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'

import { i18n } from '@/i18n'

import StartScreenComposer from './StartScreenComposer.vue'

vi.mock(
  import('@/workbench/extensions/agent/composables/agent/useAgentAttachmentUploads'),
  () => ({
    useAgentAttachmentUploads: () =>
      ({ attachment: { addFiles: vi.fn(), cancelUpload: vi.fn() } }) as never
  })
)

const ComposerStub = defineComponent({
  props: { hasWorkflowTarget: { type: Boolean, default: false } },
  emits: ['send'],
  setup(props, { emit, expose }) {
    expose({ focus: () => {} })
    return () =>
      h(
        'button',
        {
          disabled: !props.hasWorkflowTarget,
          onClick: () => emit('send', 'make a cat', [], [])
        },
        'Send'
      )
  }
})

describe('StartScreenComposer', () => {
  it('lets the agent composer send, and passes on the whole draft', async () => {
    const { emitted } = render(StartScreenComposer, {
      props: { uploadScope: 'new-tab-start:tab', draftKey: 'blank:tab' },
      global: {
        plugins: [i18n],
        stubs: { Composer: ComposerStub }
      }
    })
    const send = screen.getByRole('button', { name: 'Send' })

    expect(send).toBeEnabled()
    send.click()

    expect(emitted('send')).toEqual([
      [{ text: 'make a cat', attachments: [], workflowReferences: [] }]
    ])
  })

  function pressEscape(init: KeyboardEventInit) {
    const { emitted } = render(StartScreenComposer, {
      props: { uploadScope: 'new-tab-start:tab', draftKey: 'blank:tab' },
      global: { plugins: [i18n], stubs: { Composer: ComposerStub } }
    })
    screen
      .getByRole('button', { name: 'Send' })
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...init })
      )
    return emitted
  }

  it('leaves the composer on a bare Esc', () => {
    expect(pressEscape({})('exit')).toHaveLength(1)
  })

  it.for([
    { case: 'cancelling an IME candidate', init: { isComposing: true } },
    { case: 'with Safari composition key code', init: { keyCode: 229 } },
    { case: 'with Ctrl held', init: { ctrlKey: true } }
  ])('stays in the composer on Esc $case', ({ init }) => {
    expect(pressEscape(init)()).not.toHaveProperty('exit')
  })
})
