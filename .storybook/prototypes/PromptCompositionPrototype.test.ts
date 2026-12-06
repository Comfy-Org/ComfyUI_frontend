import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import PromptCompositionPrototype from './PromptCompositionPrototype.vue'

function renderPrototype(readOnly = false) {
  render(PromptCompositionPrototype, {
    props: { initialText: 'a ceramic cup', initialVariables: [], readOnly },
    global: { plugins: [i18n] }
  })
}

describe('progressive prompt editor', () => {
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

  it('keeps syntax assistance opt-in and read-only text inspectable', async () => {
    render(PromptCompositionPrototype, {
      props: {
        initialText: '<Picture 1> <Video 1> <Audio 1>',
        initialVariables: [],
        readOnly: true
      },
      global: { plugins: [i18n] }
    })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.queryByText('Image syntax')).not.toBeInTheDocument()
    await user.click(dialog.getByText('Syntax options'))
    await user.click(dialog.getByRole('checkbox'))
    for (const type of ['Image', 'Video', 'Audio'])
      expect(dialog.getByText(`${type} syntax`)).toBeVisible()
    expect(dialog.getByRole('textbox', { name: 'Prompt' })).toHaveAttribute(
      'readonly'
    )
    expect(dialog.getByRole('textbox', { name: 'Prompt' })).toHaveValue(
      '<Picture 1> <Video 1> <Audio 1>'
    )
    expect(dialog.getByRole('button', { name: 'Make variable' })).toBeDisabled()
  })
})
