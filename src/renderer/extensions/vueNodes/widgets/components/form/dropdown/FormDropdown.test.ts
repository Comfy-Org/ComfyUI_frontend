import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, waitFor } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { reactive, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { safeSessionStorage } from '@/base/storage/safeStorage'
import { useToast } from '@/components/ui/toast/toastStore'
import { useTransformState } from '@/renderer/core/layout/transform/useTransformState'
import { mockPagedList } from '@/utils/__tests__/pagedListUtils'
import { pagedItems } from '@/utils/pagedList'
import type { MaybePaged } from '@/utils/pagedList'

import FormDropdown from './FormDropdown.vue'
import { DROPDOWN_PANEL_CLASS } from './shared'
import type { FormDropdownItem } from './types'

function createItem(id: string, name: string): FormDropdownItem {
  return { id, preview_url: '', name, label: name }
}

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en: {} } })

vi.mock(import('@/renderer/core/layout/transform/useTransformState'))

const MockFormDropdownMenu = {
  name: 'FormDropdownMenu',
  setup: () => ({ pagedItems }),
  props: [
    'items',
    'isSelected',
    'filterOptions',
    'sortOptions',
    'maxSelectable',
    'disabled',
    'showOwnershipFilter',
    'ownershipOptions',
    'showBaseModelFilter',
    'baseModelOptions',
    'candidateIndex',
    'candidateLabel',
    'selectedItems',
  ],
  template: `<div class="mock-menu" data-testid="dropdown-menu" :data-candidate-index="candidateIndex" :data-candidate-label="candidateLabel ?? ''" :data-items="JSON.stringify(pagedItems(items))">
      <button
        v-for="(item, index) in pagedItems(items)"
        :key="item.id"
        type="button"
        @click="$emit('item-click', item, index)"
      >
        {{ item.label ?? item.name }}
      </button>
      <button type="button" @click="$emit('search-enter')">Search enter</button>
      <button type="button" @click="$emit('reorder', selectedItems.map((item) => item.id).reverse())">Reverse selection</button>
      <button type="button" @click="$emit('deselect', 'first')">Deselect first</button>
    </div>`,
}

const MockFormDropdownInput = {
  name: 'FormDropdownInput',
  setup(
    _: unknown,
    { expose }: { expose: (exposed: { focus: () => void }) => void },
  ) {
    const triggerButton = ref<HTMLButtonElement>()
    expose({
      focus: () => triggerButton.value?.focus(),
    })
    return { triggerButton }
  },
  template:
    '<button ref="triggerButton" class="mock-dropdown-trigger" @click="$emit(\'select-click\', $event)">Open</button>',
}

interface MountDropdownOptions {
  searcher?: (
    query: string,
    items: readonly FormDropdownItem[],
    onCleanup: (cleanupFn: () => void) => void,
  ) => Promise<readonly FormDropdownItem[]>
  multiple?: boolean | number
  minSelected?: number
  selected?: Set<string>
  searchQuery?: string
  onUpdateSelected?: (selected: Set<string>) => void
  onUpdateIsOpen?: (isOpen: boolean) => void
}

function flushPromises() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function mountDropdown(
  items: MaybePaged<FormDropdownItem>,
  options: MountDropdownOptions = {},
) {
  const user = userEvent.setup()
  const result = render(FormDropdown, {
    props: {
      items,
      multiple: options.multiple,
      minSelected: options.minSelected,
      selected: options.selected,
      searcher: options.searcher,
      searchQuery: options.searchQuery,
      'onUpdate:selected': options.onUpdateSelected,
      'onUpdate:isOpen': options.onUpdateIsOpen,
    },
    global: {
      plugins: [i18n, getActivePinia()!],
      stubs: {
        FormDropdownInput: MockFormDropdownInput,
        FormDropdownMenu: MockFormDropdownMenu,
      },
    },
  })
  return { ...result, user }
}

function getMenuItems(): FormDropdownItem[] {
  const menuEl = screen.getByTestId('dropdown-menu')
  return JSON.parse(menuEl.getAttribute('data-items') ?? '[]')
}

function getCandidateIndex(): number {
  const menuEl = screen.getByTestId('dropdown-menu')
  return Number(menuEl.getAttribute('data-candidate-index'))
}

function getCandidateLabel(): string {
  const menuEl = screen.getByTestId('dropdown-menu')
  return menuEl.getAttribute('data-candidate-label') ?? ''
}

async function openDropdown(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Open' }))
  await screen.findByTestId('dropdown-menu')
}

describe('FormDropdown', () => {
  describe('filteredItems updates when items prop changes', () => {
    it('updates displayed items when items prop changes', async () => {
      const { rerender, user } = mountDropdown([
        createItem('input-0', 'video1.mp4'),
        createItem('input-1', 'video2.mp4'),
      ])
      await openDropdown(user)

      expect(getMenuItems()).toHaveLength(2)

      await rerender({
        items: [
          createItem('output-0', 'rendered1.mp4'),
          createItem('output-1', 'rendered2.mp4'),
        ],
      })
      await flushPromises()

      const menuItems = getMenuItems()
      expect(menuItems).toHaveLength(2)
      expect(menuItems[0].name).toBe('rendered1.mp4')
    })

    it('updates when items change but IDs stay the same', async () => {
      const { rerender, user } = mountDropdown([createItem('1', 'alpha')])
      await openDropdown(user)

      await rerender({ items: [createItem('1', 'beta')] })
      await flushPromises()

      expect(getMenuItems()[0].name).toBe('beta')
    })

    it('updates when switching between empty and non-empty items', async () => {
      const { rerender, user } = mountDropdown([])
      await openDropdown(user)

      expect(getMenuItems()).toHaveLength(0)

      await rerender({ items: [createItem('1', 'video.mp4')] })
      await flushPromises()

      expect(getMenuItems()).toHaveLength(1)
      expect(getMenuItems()[0].name).toBe('video.mp4')

      await rerender({ items: [] })
      await flushPromises()

      expect(getMenuItems()).toHaveLength(0)
    })
  })

  it('avoids filtering work while dropdown is closed', async () => {
    const searcher = vi.fn(
      async (_query: string, sourceItems: readonly FormDropdownItem[]) =>
        sourceItems.filter((item) => item.name.includes('video')),
    )

    const { rerender } = mountDropdown(
      [createItem('1', 'video-a.mp4'), createItem('2', 'video-b.mp4')],
      { searcher },
    )
    await flushPromises()

    expect(searcher).not.toHaveBeenCalled()

    await rerender({
      items: [createItem('1', 'video-a.mp4'), createItem('2', 'video-b.mp4')],
      searcher,
      searchQuery: 'video-a',
    })
    await rerender({
      items: [createItem('3', 'video-c.mp4'), createItem('4', 'video-d.mp4')],
      searcher,
      searchQuery: 'video-a',
    })
    await flushPromises()

    expect(searcher).not.toHaveBeenCalled()
    expect(screen.queryByTestId('dropdown-menu')).not.toBeInTheDocument()
  })

  it('runs filtering when dropdown opens', async () => {
    const searcher = vi.fn(
      async (_query: string, sourceItems: readonly FormDropdownItem[]) =>
        sourceItems.filter((item) => item.id === 'keep'),
    )

    const { user } = mountDropdown(
      [createItem('keep', 'alpha'), createItem('drop', 'beta')],
      { searcher },
    )
    await flushPromises()

    await openDropdown(user)

    expect(searcher).toHaveBeenCalled()
    expect(getMenuItems().map((item) => item.id)).toEqual(['keep'])
  })

  it.for([
    {
      source: 'array',
      wrap: (items: FormDropdownItem[]) => items,
    },
    {
      source: 'paged',
      wrap: (items: FormDropdownItem[]) => mockPagedList({ items }),
    },
  ])(
    'selects the top matching item from a $source source when Enter is pressed in search',
    async ({ wrap }) => {
      const items = wrap([
        createItem('beta', 'beta.ckpt'),
        createItem('alpha', 'alpha.ckpt'),
      ])
      const onUpdateSelected = vi.fn()
      const { user } = mountDropdown(items, {
        searchQuery: 'alp',
        onUpdateSelected,
      })
      await openDropdown(user)

      await user.click(screen.getByRole('button', { name: 'Search enter' }))
      await flushPromises()

      expect(onUpdateSelected).toHaveBeenCalledWith(new Set(['alpha']))
      expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus()
    },
  )

  it('keeps the selected item when it is clicked again in single-select mode', async () => {
    const onUpdateSelected = vi.fn()
    const onUpdateIsOpen = vi.fn()
    const item = createItem('image', 'photo.png')
    const { user } = mountDropdown([item], {
      selected: new Set([item.id]),
      onUpdateSelected,
      onUpdateIsOpen,
    })
    await openDropdown(user)

    await user.click(screen.getByRole('button', { name: item.label }))

    expect(onUpdateSelected).not.toHaveBeenCalled()
    expect(onUpdateIsOpen).toHaveBeenLastCalledWith(false)
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus()
  })

  it('replaces the selected item when a different item is clicked in single-select mode', async () => {
    const onUpdateSelected = vi.fn()
    const firstItem = createItem('first', 'first.png')
    const secondItem = createItem('second', 'second.png')
    const { user } = mountDropdown([firstItem, secondItem], {
      selected: new Set([firstItem.id]),
      onUpdateSelected,
    })
    await openDropdown(user)

    await user.click(screen.getByRole('button', { name: secondItem.label }))

    expect(onUpdateSelected).toHaveBeenCalledWith(new Set([secondItem.id]))
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus()
  })

  it.for([
    {
      name: 'clears a single-select dropdown that allows no selection',
      multiple: 1,
      minSelected: 0,
      selected: ['first'],
      expected: [],
    },
    {
      name: 'deselects while more than the minimum stay selected',
      multiple: 3,
      minSelected: 1,
      selected: ['first', 'second'],
      expected: ['second'],
    },
    {
      name: 'refuses to deselect below the minimum',
      multiple: 3,
      minSelected: 1,
      selected: ['first'],
      expected: undefined,
    },
  ])(
    '$name when a selected item is clicked',
    async ({ multiple, minSelected, selected, expected }) => {
      const onUpdateSelected = vi.fn()
      const { user } = mountDropdown(
        [createItem('first', 'first.png'), createItem('second', 'second.png')],
        {
          multiple,
          minSelected,
          selected: new Set(selected),
          onUpdateSelected,
        },
      )
      await openDropdown(user)

      await user.click(screen.getByRole('button', { name: 'first.png' }))

      expect(onUpdateSelected.mock.lastCall).toEqual(
        expected && [new Set(expected)],
      )
    },
  )

  it('shows one expiring toast for refused selections at either limit', async () => {
    const { user } = mountDropdown(
      [
        createItem('first', 'first.png'),
        createItem('second', 'second.png'),
        createItem('third', 'third.png'),
      ],
      { multiple: 2, minSelected: 2, selected: new Set(['first', 'second']) },
    )
    await openDropdown(user)

    await user.click(screen.getByRole('button', { name: 'third.png' }))
    await user.click(screen.getByRole('button', { name: 'first.png' }))

    const { toasts } = useToast()
    expect(toasts.map(({ title }) => title)).toEqual([
      'widgets.uploadSelect.minSelectionReached',
    ])
    expect(toasts[0].duration).toBeLessThan(Number.POSITIVE_INFINITY)
  })

  it('saves the order the selection is rearranged into', async () => {
    const onUpdateSelected = vi.fn()
    const { user } = mountDropdown(
      [
        createItem('first', 'first.png'),
        createItem('second', 'second.png'),
        createItem('third', 'third.png'),
      ],
      {
        multiple: 3,
        selected: new Set(['third', 'first']),
        onUpdateSelected,
      },
    )
    await openDropdown(user)

    await user.click(screen.getByRole('button', { name: 'Reverse selection' }))

    expect([...onUpdateSelected.mock.lastCall![0]]).toEqual(['first', 'third'])
  })

  it.for([
    { name: 'removes it', minSelected: 0, expected: ['third'] },
    { name: 'refuses below min', minSelected: 2, expected: undefined },
  ])(
    '$name when an item is deselected from the selection strip',
    async ({ minSelected, expected }) => {
      const onUpdateSelected = vi.fn()
      const { user } = mountDropdown(
        [
          createItem('first', 'first.png'),
          createItem('second', 'second.png'),
          createItem('third', 'third.png'),
        ],
        {
          multiple: 3,
          minSelected,
          selected: new Set(['first', 'third']),
          onUpdateSelected,
        },
      )
      await openDropdown(user)

      await user.click(screen.getByRole('button', { name: 'Deselect first' }))

      expect(onUpdateSelected.mock.lastCall).toEqual(
        expected && [new Set(expected)],
      )
    },
  )

  it('ignores a rearranged selection once the dropdown is disabled', async () => {
    const onUpdateSelected = vi.fn()
    const { user, rerender } = mountDropdown(
      [createItem('first', 'first.png'), createItem('second', 'second.png')],
      { multiple: 2, selected: new Set(['first', 'second']), onUpdateSelected },
    )
    await openDropdown(user)
    await rerender({ disabled: true })

    await user.click(screen.getByRole('button', { name: 'Reverse selection' }))

    expect(onUpdateSelected).not.toHaveBeenCalled()
  })

  it('does not select when Enter is pressed with an empty search query', async () => {
    const onUpdateSelected = vi.fn()
    const { user } = mountDropdown(
      [createItem('beta', 'beta.ckpt'), createItem('alpha', 'alpha.ckpt')],
      { onUpdateSelected },
    )
    await openDropdown(user)

    await user.click(screen.getByRole('button', { name: 'Search enter' }))
    await flushPromises()

    expect(onUpdateSelected).not.toHaveBeenCalled()
  })

  it('does not treat closed full-list items as current search results', async () => {
    const onUpdateSelected = vi.fn()
    const { user } = mountDropdown(
      [createItem('beta', 'beta.ckpt'), createItem('alpha', 'alpha.ckpt')],
      { searchQuery: 'alp', onUpdateSelected },
    )
    await flushPromises()

    expect(screen.queryByTestId('dropdown-menu')).not.toBeInTheDocument()

    await user.keyboard('{Enter}')

    expect(onUpdateSelected).not.toHaveBeenCalled()
  })

  it('searches the latest query before selecting the top search result', async () => {
    const onUpdateSelected = vi.fn()
    const searcher = vi.fn(
      async (query: string, sourceItems: readonly FormDropdownItem[]) => {
        if (query.trim() === '') return sourceItems
        return sourceItems.filter((item) => item.name.includes(query))
      },
    )

    const items = [
      createItem('beta', 'beta.ckpt'),
      createItem('alpha', 'alpha.ckpt'),
    ]
    const { rerender, user } = mountDropdown(items, {
      searcher,
      onUpdateSelected,
    })
    await openDropdown(user)

    await rerender({
      items,
      searcher,
      searchQuery: 'alp',
      'onUpdate:selected': onUpdateSelected,
    })

    expect(getCandidateIndex()).toBe(-1)

    await user.click(screen.getByRole('button', { name: 'Search enter' }))
    await flushPromises()

    expect(onUpdateSelected).toHaveBeenCalledWith(new Set(['alpha']))
    expect(searcher).toHaveBeenCalledWith('alp', items, expect.any(Function))
  })

  it('provides the candidate label for screen reader announcement', async () => {
    const { user } = mountDropdown(
      [createItem('beta', 'beta.ckpt'), createItem('alpha', 'alpha.ckpt')],
      { searchQuery: 'alp' },
    )
    await openDropdown(user)

    expect(getCandidateIndex()).toBe(0)
    expect(getCandidateLabel()).toBe('alpha.ckpt')
  })

  it.for([
    {
      change: 'query',
      nextQuery: 'bet',
      nextItems: (items: FormDropdownItem[]) => items,
    },
    {
      change: 'source',
      nextQuery: 'alp',
      nextItems: () => [createItem('beta', 'beta.ckpt')],
    },
  ])(
    'does not select a stale result if the $change changes before Enter search resolves',
    async ({ nextQuery, nextItems }) => {
      const onUpdateSelected = vi.fn()
      let resolveAlphaSearch: () => void = () => {}
      const searcher = vi.fn(
        (query: string, sourceItems: readonly FormDropdownItem[]) => {
          if (query === 'alp') {
            return new Promise<FormDropdownItem[]>((resolve) => {
              resolveAlphaSearch = () =>
                resolve(sourceItems.filter((item) => item.name.includes(query)))
            })
          }

          if (query.trim() === '') return Promise.resolve(sourceItems)
          return Promise.resolve(
            sourceItems.filter((item) => item.name.includes(query)),
          )
        },
      )

      const items = [
        createItem('beta', 'beta.ckpt'),
        createItem('alpha', 'alpha.ckpt'),
      ]
      const { rerender, user } = mountDropdown(items, {
        searcher,
        onUpdateSelected,
      })
      await openDropdown(user)

      await rerender({
        items,
        searcher,
        searchQuery: 'alp',
        'onUpdate:selected': onUpdateSelected,
      })
      await user.click(screen.getByRole('button', { name: 'Search enter' }))
      const resolveEnterSearch = resolveAlphaSearch

      await rerender({
        items: nextItems(items),
        searcher,
        searchQuery: nextQuery,
        'onUpdate:selected': onUpdateSelected,
      })
      resolveEnterSearch()
      resolveAlphaSearch()
      await flushPromises()

      expect(searcher).toHaveBeenCalledWith('alp', items, expect.any(Function))
      expect(onUpdateSelected).not.toHaveBeenCalled()
    },
  )

  it('restores trigger focus after Escape', async () => {
    const { user } = mountDropdown([createItem('1', 'alpha')])
    await openDropdown(user)
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus(),
    )
    expect(screen.queryByTestId('dropdown-menu')).not.toBeInTheDocument()
  })

  it.for([
    { type: 'resize', target: window },
    { type: 'scroll', target: document },
  ])('dismisses on viewport $type', async ({ type, target }) => {
    const { user } = mountDropdown([createItem('1', 'alpha')])
    await openDropdown(user)
    await fireEvent(target, new Event(type))
    expect(screen.queryByTestId('dropdown-menu')).not.toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus(),
    )
  })

  it('closes on a pointerdown outside the menu and trigger', async () => {
    const onUpdateIsOpen = vi.fn()
    const { user } = mountDropdown([createItem('1', 'alpha')], {
      onUpdateIsOpen,
    })
    await openDropdown(user)

    expect(onUpdateIsOpen).toHaveBeenLastCalledWith(true)

    const outside = document.createElement('div')
    document.body.appendChild(outside)
    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await flushPromises()

    expect(onUpdateIsOpen).toHaveBeenLastCalledWith(false)
    outside.remove()
  })

  it('keeps the menu open when the canvas viewport moves', async () => {
    const camera = reactive({ x: 0, y: 0, z: 1 })
    vi.mocked(useTransformState()).camera = camera
    const onUpdateIsOpen = vi.fn()
    const { user } = mountDropdown([createItem('1', 'alpha')], {
      onUpdateIsOpen,
    })
    await openDropdown(user)

    expect(onUpdateIsOpen).toHaveBeenLastCalledWith(true)

    camera.x += 77
    await flushPromises()

    expect(screen.getByTestId('dropdown-menu')).toBeVisible()
  })

  it('stays open on a pointerdown inside the menu', async () => {
    const onUpdateIsOpen = vi.fn()
    const { user } = mountDropdown([createItem('1', 'alpha')], {
      onUpdateIsOpen,
    })
    await openDropdown(user)

    screen
      .getByTestId('dropdown-menu')
      .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await flushPromises()

    expect(onUpdateIsOpen).toHaveBeenLastCalledWith(true)
  })

  it('stays open on a pointerdown inside a body-teleported sub-popover panel', async () => {
    const onUpdateIsOpen = vi.fn()
    const { user } = mountDropdown([createItem('1', 'alpha')], {
      onUpdateIsOpen,
    })
    await openDropdown(user)

    const panel = document.createElement('div')
    panel.classList.add(DROPDOWN_PANEL_CLASS)
    const option = document.createElement('button')
    panel.appendChild(option)
    document.body.appendChild(panel)

    option.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await flushPromises()

    expect(onUpdateIsOpen).toHaveBeenLastCalledWith(true)
    panel.remove()
  })

  it('opens the next dropdown at the size the last one was resized to', async () => {
    onTestFinished(() =>
      safeSessionStorage.removeItem('Comfy.FormDropdown.PanelSize'),
    )
    const items = [createItem('input-0', 'video1.mp4')]
    const first = mountDropdown(items)
    await openDropdown(first.user)

    screen
      .getByRole('button', { name: 'widgets.uploadSelect.resizeLeftCorner' })
      .focus()
    await first.user.keyboard('{ArrowLeft}')
    first.unmount()

    const second = mountDropdown(items)
    await openDropdown(second.user)

    expect(screen.getByRole('dialog')).toHaveStyle({
      width: '320px',
      height: '320px',
    })
  })

  it('raises a saved size below the minimum to the minimum', async () => {
    safeSessionStorage.setItem(
      'Comfy.FormDropdown.PanelSize',
      JSON.stringify({ width: 288, height: 500 }),
    )
    onTestFinished(() =>
      safeSessionStorage.removeItem('Comfy.FormDropdown.PanelSize'),
    )
    const { user } = mountDropdown([createItem('input-0', 'video1.mp4')])
    await openDropdown(user)

    expect(screen.getByRole('dialog')).toHaveStyle({
      width: '320px',
      height: '500px',
    })
  })

  it('does not select a search result from multi-select dropdowns', async () => {
    const onUpdateSelected = vi.fn()
    const { user } = mountDropdown(
      [createItem('beta', 'beta.ckpt'), createItem('alpha', 'alpha.ckpt')],
      { multiple: true, searchQuery: 'alp', onUpdateSelected },
    )
    await openDropdown(user)

    expect(getCandidateIndex()).toBe(-1)

    await user.click(screen.getByRole('button', { name: 'Search enter' }))
    await flushPromises()

    expect(onUpdateSelected).not.toHaveBeenCalled()
  })
})
