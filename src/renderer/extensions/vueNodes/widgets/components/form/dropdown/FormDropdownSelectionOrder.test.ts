import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import FormDropdownSelectionOrder from './FormDropdownSelectionOrder.vue'
import type { FormDropdownItem } from './types'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: { remove: 'Remove' },
      widgets: { uploadSelect: { nextSelectionSlot: '{index}. Empty' } },
    },
  },
})

const items: FormDropdownItem[] = ['a.png', 'b.png', 'c.png'].map((name) => ({
  id: name,
  name,
}))

function renderOrder({ max = items.length } = {}) {
  const onReorder = vi.fn()
  const onDeselect = vi.fn()
  render(FormDropdownSelectionOrder, {
    props: { items, max, onReorder, onDeselect },
    global: { plugins: [i18n] },
  })
  return { onReorder, onDeselect, entries: screen.getAllByRole('listitem') }
}

describe('FormDropdownSelectionOrder', () => {
  it('numbers the entries in selection order', () => {
    const { entries } = renderOrder()

    expect(entries.map((entry) => entry.getAttribute('aria-label'))).toEqual([
      '1. a.png',
      '2. b.png',
      '3. c.png',
    ])
  })

  it.for([
    { key: '{ArrowRight}', index: 0, expected: ['b.png', 'a.png', 'c.png'] },
    { key: '{ArrowLeft}', index: 2, expected: ['a.png', 'c.png', 'b.png'] },
    { key: '{ArrowLeft}', index: 0, expected: undefined },
    { key: '{ArrowRight}', index: 2, expected: undefined },
  ])('moves entry $index with $key', async ({ key, index, expected }) => {
    const user = userEvent.setup()
    const { onReorder, entries } = renderOrder()
    entries[index].focus()

    await user.keyboard(key)

    expect(onReorder.mock.lastCall).toEqual(expected && [expected])
  })

  it('deselects a dragged entry dropped on the remove zone', async () => {
    const { onDeselect, onReorder, entries } = renderOrder()
    expect(screen.queryByLabelText('Remove')).not.toBeInTheDocument()

    await fireEvent.dragStart(entries[1])
    await fireEvent.drop(screen.getByLabelText('Remove'))

    expect(onDeselect).toHaveBeenCalledExactlyOnceWith('b.png')
    expect(onReorder).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('Remove')).not.toBeInTheDocument()
  })

  it('deselects an entry from its context menu', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    const { onDeselect, entries } = renderOrder()

    await user.pointer({ keys: '[MouseRight]', target: entries[1] })
    await user.click(await screen.findByRole('menuitem', { name: 'Remove' }))

    expect(onDeselect).toHaveBeenCalledExactlyOnceWith('b.png')
  })

  it('moves a dragged entry to the slot it is dropped on', async () => {
    const { onReorder, entries } = renderOrder()

    await fireEvent.dragStart(entries[2])
    await fireEvent.drop(entries[0])

    expect(onReorder).toHaveBeenCalledWith(['c.png', 'a.png', 'b.png'])
  })

  it('moves a dragged entry to the end when dropped past the last entry', async () => {
    const { onReorder, entries } = renderOrder({ max: 4 })

    await fireEvent.dragStart(entries[0])
    await fireEvent.drop(screen.getByRole('list'))

    expect(onReorder).toHaveBeenCalledWith(['b.png', 'c.png', 'a.png'])
  })

  it.for([
    { max: 3, expected: ['1. a.png', '2. b.png', '3. c.png'] },
    { max: 5, expected: ['1. a.png', '2. b.png', '3. c.png', '4. Empty'] },
  ])(
    'shows an empty slot for the next pick only below max $max',
    ({ max, expected }) => {
      const { entries } = renderOrder({ max })

      expect(entries.map((entry) => entry.getAttribute('aria-label'))).toEqual(
        expected,
      )
    },
  )
})
