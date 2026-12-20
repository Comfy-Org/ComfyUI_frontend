import { fireEvent, render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { assert, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'

import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'

import { i18n } from '@/i18n'

import PromptCompositionPrototype from './PromptCompositionPrototype.vue'

vi.mock(import('@/scripts/api'))

const PrototypeWithProvider = defineComponent({
  components: { TooltipProvider, PromptCompositionPrototype },
  inheritAttrs: false,
  template:
    '<TooltipProvider><PromptCompositionPrototype v-bind="$attrs" /></TooltipProvider>',
})

function renderPrototype(initialText = 'a ceramic cup') {
  render(PrototypeWithProvider, {
    attrs: { initialText, initialVariables: [] },
    global: { plugins: [i18n] },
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
    await user.click(dialog.getByRole('button', { name: 'Add variable' }))
    expect(editor).toHaveValue('[[variable_1]]')
    await user.clear(editor)
    await user.type(editor, 'vase')
    await user.click(dialog.getByRole('button', { name: 'Variable 1 actions' }))
    await user.click(screen.getByRole('menuitem', { name: 'Remove variable' }))
    expect(editor).toHaveValue('vase')
    expect(dialog.queryByRole('region', { name: 'Local variables' })).toBeNull()
    await user.click(editor)
    await user.keyboard('{Control>}z{/Control}')
    expect(
      dialog.getByRole('textbox', { name: 'Variable 1 value' }),
    ).toHaveValue('cup')
    await user.click(dialog.getByRole('button', { name: 'Close editor' }))
    expect(screen.getByRole('textbox', { name: 'Prompt' })).not.toHaveAttribute(
      'readonly',
    )
  })

  it('repairs repeated missing references with one variable and protects it from deletion', async () => {
    renderPrototype('[[Brand]] and [[Brand]]')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = within(screen.getByRole('dialog'))
    await user.click(
      dialog.getByRole('button', { name: 'Create variable Brand' }),
    )
    const value = dialog.getByRole('textbox', { name: 'Brand value' })
    expect(value).toHaveFocus()
    await user.type(value, 'blue $&')
    await user.click(dialog.getByRole('button', { name: 'Brand actions' }))
    expect(
      screen.getByRole('menuitem', { name: 'Remove variable' }),
    ).toHaveAttribute('aria-disabled', 'true')
    await user.keyboard('{Escape}')
    await user.click(dialog.getByRole('button', { name: 'Resolved text' }))
    expect(
      dialog.getByRole('region', { name: 'Resolved text' }),
    ).toHaveTextContent('blue $& and blue $&')
    expect(dialog.getByRole('textbox', { name: 'Prompt' })).toHaveValue(
      '[[Brand]] and [[Brand]]',
    )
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
    await user.click(dialog.getByRole('button', { name: 'Add variable' }))
    expect(editor).toHaveValue('[[variable_2]] [[variable_1]]')
    expect(
      dialog.getByRole('textbox', { name: 'Variable 2 value' }),
    ).toHaveValue('cup')
    expect(
      dialog.getByRole('button', { name: 'Create variable variable_1' }),
    ).toBeEnabled()
    expect(dialog.getByText('Missing local variable')).toBeVisible()
    await user.click(dialog.getByRole('button', { name: 'Variable 2 actions' }))
    await user.click(screen.getByRole('menuitem', { name: /^Insert again/ }))
    expect(editor).toHaveValue('[[variable_2]][[variable_2]] [[variable_1]]')
  })

  it('reveals local controls after selection conversion and undoes it as one edit', async () => {
    renderPrototype()
    const user = userEvent.setup()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(
      dialog.queryByRole('region', { name: 'Local variables' }),
    ).not.toBeInTheDocument()
    const editor = dialog.getByRole('textbox', { name: 'Prompt' })
    await user.click(editor)
    await user.keyboard('{Control>}a{/Control}')
    await user.click(dialog.getByRole('button', { name: 'Add variable' }))
    const variableValue = dialog.getByRole('textbox', {
      name: 'Variable 1 value',
    })
    expect(variableValue).toHaveValue('a ceramic cup')
    expect(variableValue).toHaveFocus()
    await user.click(editor)
    await user.keyboard('{Control>}z{/Control}')
    expect(editor).toHaveValue('a ceramic cup')
    expect(
      dialog.queryByRole('region', { name: 'Local variables' }),
    ).not.toBeInTheDocument()
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
    const label = dialog.getByRole('textbox', { name: 'Label' })
    await user.clear(label)
    await user.type(label, "Item's & style")
    const value = dialog.getByRole('textbox', { name: "Item's & style value" })
    await user.clear(value)
    await user.type(value, 'a glass vase')
    await user.click(dialog.getByText('Resolved text'))
    expect(
      dialog.getByRole('region', { name: 'Resolved text' }),
    ).toHaveTextContent('a glass vase')
  })

  it('completes and checks references in the chosen model format', async () => {
    renderPrototype('Edit ')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = within(screen.getByRole('dialog'))
    await user.click(
      dialog.getByRole('combobox', { name: 'Model reference format' }),
    )
    await user.click(screen.getByRole('option', { name: 'MiniMax H3' }))
    expect(
      dialog.getByRole('combobox', { name: 'Model reference format' }),
    ).toHaveTextContent('MiniMax H3')
    const editor = dialog.getByRole('textbox', { name: 'Prompt' })
    await user.click(editor)
    await user.keyboard('{End}<vid2')
    expect(
      screen.getAllByRole('option').map((option) => option.textContent.trim()),
    ).toEqual(['<Video 2>Video reference'])
    await user.keyboard('{Escape}{Backspace>5/}<Video 2> then <Video 4> ')
    expect(editor).toHaveValue('Edit <Video 2> then <Video 4> ')
    expect(
      within(dialog.getByLabelText('References in this prompt')).getByText(
        '<Video 2>',
      ),
    ).toBeVisible()
    expect(
      dialog.getByText('MiniMax H3 takes up to 3 videos'),
    ).toBeInTheDocument()
  })

  it('keeps references inspectable in read-only documents', async () => {
    render(PrototypeWithProvider, {
      attrs: {
        initialText: '<Picture 1> <Video 1> <Audio 1>',
        initialVariables: [],
        initialReferenceFormat: 'minimax-h3',
        readOnly: true,
      },
      global: { plugins: [i18n] },
    })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(
      dialog.getByLabelText('References in this prompt'),
    ).toHaveTextContent('<Picture 1><Video 1><Audio 1>')
    expect(dialog.getByRole('textbox', { name: 'Prompt' })).toHaveAttribute(
      'readonly',
    )
    expect(
      dialog.queryByRole('button', { name: 'Add variable' }),
    ).not.toBeInTheDocument()
  })
})
