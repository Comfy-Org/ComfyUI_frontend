import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'

import { i18n } from '@/i18n'

import StartScreenSearchBox from './StartScreenSearchBox.vue'

function renderSearchBox(props: {
  modelValue?: string
  composing?: boolean
  expanded?: boolean
  activeDescendant?: string
}) {
  return render(StartScreenSearchBox, {
    props: {
      modelValue: 'flux',
      uploadScope: 'new-tab-start:tab',
      draftKey: 'blank:tab',
      ...props
    },
    global: { plugins: [i18n] }
  })
}

describe('StartScreenSearchBox', () => {
  it('exposes combobox aria attributes and activeDescendant only when expanded', async () => {
    const { rerender } = renderSearchBox({
      expanded: true,
      activeDescendant: 'new-tab-start-option-1'
    })
    const field = screen.getByRole('combobox')

    expect(field).toHaveAttribute('aria-expanded', 'true')
    expect(field).toHaveAttribute('aria-controls', 'new-tab-start-results')
    expect(field).toHaveAttribute(
      'aria-activedescendant',
      'new-tab-start-option-1'
    )

    await rerender({
      expanded: false,
      activeDescendant: 'new-tab-start-option-1'
    })
    expect(field).not.toHaveAttribute('aria-activedescendant')
  })

  it.for([
    { key: '{Enter}', event: 'enter' },
    { key: '{ArrowDown}', event: 'move' },
    { key: '{ArrowUp}', event: 'move' }
  ])('acts on $key', async ({ key, event }) => {
    const { emitted } = renderSearchBox({})
    screen.getByRole('combobox').focus()

    await userEvent.keyboard(key)

    expect(emitted(event)).toHaveLength(1)
  })

  it.for([
    { case: 'mid-composition', init: { isComposing: true } },
    { case: 'with Safari composition key code', init: { keyCode: 229 } }
  ])('leaves Enter and arrows to the input method $case', ({ init }) => {
    const { emitted } = renderSearchBox({})
    const field = screen.getByRole('combobox')

    for (const key of ['Enter', 'ArrowDown', 'ArrowUp'])
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, ...init })
      )

    expect(emitted('enter')).toBeUndefined()
    expect(emitted('move')).toBeUndefined()
  })

  it.for([
    { source: 'field', target: () => screen.getByRole('combobox') },
    {
      source: 'clear button',
      target: () => screen.getByRole('button', { name: 'Clear search' })
    }
  ])('clears the query on Esc from the $source', async ({ target }) => {
    const { emitted } = renderSearchBox({})
    target().focus()

    await userEvent.keyboard('{Escape}')

    expect(emitted('update:modelValue')).toEqual([['']])
    expect(emitted('searchInput')).toEqual([['']])
  })

  it.for([
    { case: 'cancelling an IME candidate', init: { isComposing: true } },
    { case: 'with Safari composition key code', init: { keyCode: 229 } },
    { case: 'with Shift held', init: { shiftKey: true } }
  ])('keeps the query on Esc $case', ({ init }) => {
    const { emitted } = renderSearchBox({})

    screen
      .getByRole('combobox')
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...init })
      )

    expect(emitted('update:modelValue')).toBeUndefined()
  })

  it('shows the leading icon while the composer is empty and hides it once it has content', async () => {
    const hasContent = ref(false)
    const StartScreenComposerStub = defineComponent({
      setup(_, { expose }) {
        expose({ focus: () => {}, hasContent })
        return () => h('div')
      }
    })
    render(StartScreenSearchBox, {
      props: {
        composing: true,
        modelValue: '',
        uploadScope: 'new-tab-start:tab',
        draftKey: 'blank:tab'
      },
      global: {
        plugins: [i18n],
        stubs: { StartScreenComposer: StartScreenComposerStub }
      }
    })

    expect(
      screen.getByTestId('new-tab-start-search-box-icon')
    ).toBeInTheDocument()

    hasContent.value = true
    await nextTick()
    expect(screen.queryByTestId('new-tab-start-search-box-icon')).toBeNull()

    hasContent.value = false
    await nextTick()
    expect(
      screen.getByTestId('new-tab-start-search-box-icon')
    ).toBeInTheDocument()
  })
})
