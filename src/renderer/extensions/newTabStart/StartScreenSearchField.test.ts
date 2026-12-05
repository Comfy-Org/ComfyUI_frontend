import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import StartScreenSearchField from './StartScreenSearchField.vue'

function renderField(props: { expanded?: boolean; activeDescendant?: string }) {
  return render(StartScreenSearchField, {
    props: { modelValue: 'flux', ...props },
    global: { plugins: [i18n] }
  })
}

describe('StartScreenSearchField', () => {
  it('is a combobox that points at the highlighted result while the menu is open', () => {
    renderField({ expanded: true, activeDescendant: 'new-tab-start-option-1' })
    const field = screen.getByRole('combobox')

    expect(field).toHaveAttribute('aria-expanded', 'true')
    expect(field).toHaveAttribute('aria-controls', 'new-tab-start-results')
    expect(field).toHaveAttribute(
      'aria-activedescendant',
      'new-tab-start-option-1'
    )
  })

  it('points at no result while the menu is closed', () => {
    renderField({ expanded: false, activeDescendant: 'new-tab-start-option-1' })

    expect(screen.getByRole('combobox')).not.toHaveAttribute(
      'aria-activedescendant'
    )
  })

  it.for([
    { key: '{Enter}', event: 'enter' },
    { key: '{ArrowDown}', event: 'move' },
    { key: '{ArrowUp}', event: 'move' }
  ])('acts on $key', async ({ key, event }) => {
    const { emitted } = renderField({})
    screen.getByRole('combobox').focus()

    await userEvent.keyboard(key)

    expect(emitted(event)).toHaveLength(1)
  })

  it.for([
    { case: 'mid-composition', init: { isComposing: true } },
    { case: 'with Safari composition key code', init: { keyCode: 229 } }
  ])('leaves Enter and arrows to the input method $case', ({ init }) => {
    const { emitted } = renderField({})
    const field = screen.getByRole('combobox')

    for (const key of ['Enter', 'ArrowDown', 'ArrowUp'])
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, ...init })
      )

    expect(emitted('enter')).toBeUndefined()
    expect(emitted('move')).toBeUndefined()
  })

  it('clears the query on Esc from the field', async () => {
    const { emitted } = renderField({})
    screen.getByRole('combobox').focus()

    await userEvent.keyboard('{Escape}')

    expect(emitted('update:modelValue')).toEqual([['']])
  })

  it('clears the query on Esc from the clear button too', async () => {
    const { emitted } = renderField({})
    screen.getByRole('button', { name: 'Clear search' }).focus()

    await userEvent.keyboard('{Escape}')

    expect(emitted('update:modelValue')).toEqual([['']])
  })

  it.for([
    { case: 'cancelling an IME candidate', init: { isComposing: true } },
    { case: 'with Safari composition key code', init: { keyCode: 229 } },
    { case: 'with Shift held', init: { shiftKey: true } }
  ])('keeps the query on Esc $case', ({ init }) => {
    const { emitted } = renderField({})

    screen
      .getByRole('combobox')
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...init })
      )

    expect(emitted('update:modelValue')).toBeUndefined()
  })
})
