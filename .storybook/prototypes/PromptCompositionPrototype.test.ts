import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import PromptCompositionPrototype from './PromptCompositionPrototype.vue'
import type { PromptVariableSample } from './promptComposition'

const variables: PromptVariableSample[] = [
  {
    id: 'subject',
    label: 'Product',
    source: 'graph',
    values: ['cup', 'vase', 'tote'],
    mode: 'hold'
  },
  {
    id: 'light',
    label: 'Lighting',
    source: 'snapshot',
    values: ['day', 'night'],
    mode: 'hold'
  }
]

function renderPrototype(readOnly = false) {
  render(PromptCompositionPrototype, {
    props: {
      initialText: '[[subject]] in [[light]]',
      initialVariables: variables,
      readOnly
    },
    global: { plugins: [i18n] }
  })
}

describe('prompt composition prototype', () => {
  it('inserts at the selection, undoes the edit, and renames without changing output', async () => {
    renderPrototype()
    const user = userEvent.setup()
    const editor = screen.getByRole('textbox', { name: 'Template' })
    await user.click(editor)
    await user.keyboard('{Control>}a{/Control}')
    await user.click(screen.getByRole('button', { name: 'Product' }))
    expect(editor).toHaveValue('[[subject]]')
    expect(editor).toHaveFocus()
    await user.keyboard('{Control>}z{/Control}')
    expect(editor).toHaveValue('[[subject]] in [[light]]')
    const label = screen.getByDisplayValue('Product')
    await user.clear(label)
    await user.type(label, "Item's & style")
    expect(
      screen.getByRole('textbox', { name: "Item's & style values" })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: "Cycle values for Item's & style" })
    ).toBeVisible()
    expect(
      within(screen.getByRole('region', { name: 'Sample output' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent.trim())
    ).toEqual(['cup in day', 'vase in night', 'tote in night'])
  })

  it('shows reference syntax literally and inserts it as text', async () => {
    renderPrototype()
    const user = userEvent.setup()
    await user.click(
      screen.getByRole('combobox', { name: 'Reference syntax example' })
    )
    await user.click(
      screen.getByRole('option', { name: 'Picture tags · example' })
    )
    await user.click(screen.getByRole('textbox', { name: 'Template' }))
    await user.keyboard('{Control>}a{/Control}')
    await user.click(screen.getByRole('button', { name: 'Insert <Picture 1>' }))
    expect(screen.getByRole('textbox', { name: 'Template' })).toHaveValue(
      '<Picture 1>'
    )
  })

  it('edits multiline values, cycles shorter lists, and recovers missing input with undo', async () => {
    renderPrototype()
    const user = userEvent.setup()
    const values = screen.getByRole('textbox', { name: 'Lighting values' })
    await user.clear(values)
    await user.type(values, 'sun{Enter}moon')
    expect(values).toHaveValue('sun\nmoon')
    await user.click(
      screen.getByRole('button', { name: 'Cycle values for Lighting' })
    )
    expect(screen.getByText('tote in sun')).toBeVisible()
    await user.click(
      screen.getByRole('button', { name: 'Simulate missing input' })
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Cannot preview: subject'
    )
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('tote in sun')).toBeVisible()
  })

  it('keeps read-only drafts inspectable without exposing editing actions', () => {
    renderPrototype(true)
    expect(screen.getByRole('textbox', { name: 'Template' })).toHaveAttribute(
      'readonly'
    )
    expect(
      screen.getByRole('textbox', { name: 'Lighting values' })
    ).toHaveAttribute('readonly')
    expect(screen.getByRole('button', { name: 'Product' })).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Cycle values for Lighting' })
    ).toBeDisabled()
    expect(
      screen.getByRole('combobox', { name: 'Reference syntax example' })
    ).toBeDisabled()
    expect(screen.getByText('tote in night')).toBeVisible()
  })
})
