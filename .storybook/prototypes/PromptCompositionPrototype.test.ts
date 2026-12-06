import { fireEvent, render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { assert, describe, expect, it } from 'vitest'
import { defineComponent } from 'vue'

import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'

import { i18n } from '@/i18n'

import PromptCompositionPrototype from './PromptCompositionPrototype.vue'

const PrototypeWithProvider = defineComponent({
  components: { TooltipProvider, PromptCompositionPrototype },
  inheritAttrs: false,
  template:
    '<TooltipProvider><PromptCompositionPrototype v-bind="$attrs" /></TooltipProvider>'
})

function renderPrototype(initialText = 'a ceramic cup') {
  render(PrototypeWithProvider, {
    attrs: { initialText, initialVariables: [] },
    global: { plugins: [i18n] }
  })
}

describe('progressive prompt editor', () => {
  it('removes unused variables without discarding later edits', async () => {
    renderPrototype('cup')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = within(screen.getByRole('dialog'))
    const editor = dialog.getByRole('textbox', { name: 'Prompt' })
    await user.click(editor)
    await user.keyboard('{Control>}a{/Control}')
    await user.click(dialog.getByRole('button', { name: 'Make variable' }))
    expect(
      dialog.getByText('[[variable_1]]', { selector: 'code' })
    ).toBeVisible()
    await user.clear(editor)
    await user.type(editor, 'vase')
    await user.click(dialog.getByRole('button', { name: 'Remove variable' }))
    expect(editor).toHaveValue('vase')
    expect(dialog.queryByRole('region', { name: 'Local variables' })).toBeNull()
    await user.click(dialog.getByRole('button', { name: 'Undo' }))
    expect(dialog.getByRole('textbox', { name: 'Subject value' })).toHaveValue(
      'cup'
    )
    await user.click(dialog.getByRole('button', { name: 'Close editor' }))
    expect(screen.getByRole('textbox', { name: 'Prompt' })).not.toHaveAttribute(
      'readonly'
    )
  })

  it('repairs repeated missing references with one variable and protects it from deletion', async () => {
    renderPrototype('[[Brand]] and [[Brand]]')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = within(screen.getByRole('dialog'))
    await user.click(
      dialog.getByRole('button', { name: 'Create variable Brand' })
    )
    const value = dialog.getByRole('textbox', { name: 'Brand value' })
    expect(value).toHaveFocus()
    await user.type(value, 'blue $&')
    expect(
      dialog.getByRole('button', { name: 'Remove variable' })
    ).toBeDisabled()
    await user.click(dialog.getByRole('button', { name: 'Resolved text' }))
    expect(
      dialog.getByRole('region', { name: 'Resolved text' })
    ).toHaveTextContent('blue $& and blue $&')
    expect(dialog.getByRole('textbox', { name: 'Prompt' })).toHaveValue(
      '[[Brand]] and [[Brand]]'
    )
  })

  it('clears a selection invalidated by undo', async () => {
    renderPrototype('cup')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = within(screen.getByRole('dialog'))
    const editor = dialog.getByRole('textbox', { name: 'Prompt' })
    await user.click(editor)
    await user.keyboard('x')
    assert.instanceOf(editor, HTMLTextAreaElement)
    editor.setSelectionRange(3, 4)
    await fireEvent.select(editor)
    expect(dialog.getByRole('button', { name: 'Make variable' })).toBeEnabled()
    await user.click(dialog.getByRole('button', { name: 'Undo' }))
    expect(editor).toHaveValue('cup')
    expect(dialog.getByRole('button', { name: 'Make variable' })).toBeDisabled()
  })

  it('does not bind an unresolved reference when creating a variable', async () => {
    renderPrototype('cup [[variable_1]]')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = within(screen.getByRole('dialog'))
    const editor = dialog.getByRole('textbox', { name: 'Prompt' })
    await user.click(editor)
    assert.instanceOf(editor, HTMLTextAreaElement)
    editor.setSelectionRange(0, 3)
    await fireEvent.select(editor)
    await user.click(dialog.getByRole('button', { name: 'Make variable' }))
    expect(editor).toHaveValue('[[variable_2]] [[variable_1]]')
    expect(dialog.getByRole('textbox', { name: 'Subject value' })).toHaveValue(
      'cup'
    )
    expect(
      dialog.getByRole('button', { name: 'Create variable variable_1' })
    ).toBeEnabled()
    expect(dialog.getByText('Missing local variable')).toBeVisible()
    await user.click(dialog.getByRole('button', { name: 'Insert again' }))
    expect(editor).toHaveValue('[[variable_2]][[variable_2]] [[variable_1]]')
  })

  it('reveals local controls after selection conversion and undoes it as one edit', async () => {
    renderPrototype()
    const user = userEvent.setup()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(
      dialog.queryByRole('region', { name: 'Local variables' })
    ).not.toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Make variable' })).toBeDisabled()
    const editor = dialog.getByRole('textbox', { name: 'Prompt' })
    await user.click(editor)
    await user.keyboard('{Control>}a{/Control}')
    await user.click(dialog.getByRole('button', { name: 'Make variable' }))
    expect(dialog.getByRole('textbox', { name: 'Subject value' })).toHaveValue(
      'a ceramic cup'
    )
    expect(dialog.getByRole('textbox', { name: 'Subject value' })).toHaveFocus()
    await user.click(dialog.getByRole('button', { name: 'Undo' }))
    expect(editor).toHaveValue('a ceramic cup')
    expect(
      dialog.queryByRole('region', { name: 'Local variables' })
    ).not.toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Redo' }))
    const label = dialog.getByRole('textbox', { name: 'Label' })
    await user.clear(label)
    await user.type(label, "Item's & style")
    const value = dialog.getByRole('textbox', { name: "Item's & style value" })
    await user.clear(value)
    await user.type(value, 'a glass vase')
    await user.click(dialog.getByText('Resolved text'))
    expect(
      dialog.getByRole('region', { name: 'Resolved text' })
    ).toHaveTextContent('a glass vase')
  })

  it('completes and checks references in the chosen model format', async () => {
    renderPrototype('Edit ')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = within(screen.getByRole('dialog'))
    await user.click(
      dialog.getByRole('button', { name: 'Model reference format' })
    )
    await user.click(
      dialog.getByRole('combobox', { name: 'Model reference format' })
    )
    await user.click(screen.getByRole('option', { name: 'MiniMax H3' }))
    expect(
      dialog.getByRole('button', {
        name: 'Model reference format: MiniMax H3'
      })
    ).toBeVisible()
    const editor = dialog.getByRole('textbox', { name: 'Prompt' })
    await user.click(editor)
    await user.keyboard('{End}<vid2')
    expect(
      screen.getAllByRole('option').map((option) => option.textContent.trim())
    ).toEqual(['<Video 2>Video reference'])
    await user.keyboard('{Escape}{Backspace>5/}<Video 2> then <Video 4> ')
    expect(editor).toHaveValue('Edit <Video 2> then <Video 4> ')
    expect(dialog.getByText('Video reference')).toBeVisible()
    expect(
      dialog.getByText('MiniMax H3 takes up to 3 references')
    ).toBeVisible()
  })

  it('keeps references inspectable in read-only documents', async () => {
    render(PrototypeWithProvider, {
      attrs: {
        initialText: '<Picture 1> <Video 1> <Audio 1>',
        initialVariables: [],
        initialReferenceFormat: 'minimax-h3',
        readOnly: true
      },
      global: { plugins: [i18n] }
    })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText('Image reference')).toBeVisible()
    expect(dialog.getByText('Video reference')).toBeVisible()
    expect(dialog.getByText('Audio reference')).toBeVisible()
    expect(dialog.getByRole('textbox', { name: 'Prompt' })).toHaveAttribute(
      'readonly'
    )
    expect(dialog.getByRole('button', { name: 'Make variable' })).toBeDisabled()
  })
})
