import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { assert, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref, shallowRef } from 'vue'

import { i18n } from '@/i18n'
import type { ComposerPrompt } from '@/workbench/extensions/agent/types/composerPrompt'
import type { PromptEditor } from '@/workbench/extensions/agent/types/promptEditor'

import InlinePromptEditor from './InlinePromptEditor.vue'
import { setupInlinePromptEditorDom } from './inlinePromptEditorTestSetup'

setupInlinePromptEditorDom()
vi.mock(import('@/scripts/api'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))

function setup(initial: ComposerPrompt) {
  const prompt = ref(initial)
  const exposed = shallowRef<PromptEditor | null>(null)
  render(
    defineComponent(
      () => () =>
        h(InlinePromptEditor, {
          ref: (instance) => {
            exposed.value = instance as PromptEditor | null
          },
          label: 'Prompt',
          modelValue: prompt.value,
          'onUpdate:modelValue': (next: ComposerPrompt) => {
            prompt.value = next
          },
        }),
    ),
    { global: { plugins: [i18n] } },
  )
  assert.exists(exposed.value)
  return { prompt, editor: exposed.value }
}

describe('InlinePromptEditor dictation', () => {
  it('lands where speaking began, even after earlier text is edited', () => {
    const { prompt, editor } = setup({ text: 'one two', references: [] })
    const place = editor.captureInsertion(3, 3)
    editor.replaceText(0, 0, 'zero ')
    expect(place.insertDictation('and a half')).toBe(true)
    expect(prompt.value.text).toBe('zero one and a half two')
  })

  it('keeps a reference chip on its own side of the dictated text', () => {
    const { prompt, editor } = setup({
      text: 'use  here',
      references: [{ kind: 'workflow', id: 'w', name: 'Flow', textOffset: 4 }],
    })
    const place = editor.captureInsertion(9, 9)
    expect(place.insertDictation('now')).toBe(true)
    expect(prompt.value.text).toBe('use  here now')
    expect(prompt.value.references).toEqual([
      expect.objectContaining({ id: 'w', textOffset: 4 }),
    ])
  })

  it('undoes a later correction without removing the dictation', async () => {
    const { prompt, editor } = setup({ text: '', references: [] })
    const user = userEvent.setup()
    editor.captureInsertion().insertDictation('dictated')
    editor.replaceText(8, 8, '!')
    expect(prompt.value.text).toBe('dictated!')
    screen.getByRole('textbox').focus()
    await user.keyboard('{Control>}z{/Control}')
    expect(prompt.value.text).toBe('dictated')
  })

  it('refuses once the place was given up', () => {
    const { prompt, editor } = setup({ text: 'one', references: [] })
    const place = editor.captureInsertion()
    place.cancel()
    expect(place.insertDictation('two')).toBe(false)
    expect(prompt.value.text).toBe('one')
  })
})
