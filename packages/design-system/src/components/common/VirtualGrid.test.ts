import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen } from '@testing-library/vue'
import { useElementSize } from '@vueuse/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ref } from 'vue'
import { nextTick, ref } from 'vue'

import VirtualGrid from './VirtualGrid.vue'

type TestItem = { key: string; name: string }

let mockedWidth: Ref<number>
let mockedHeight: Ref<number>
let mockedItemHeight: number

vi.mock(import('@vueuse/core'), { spy: true })

beforeEach(() => {
  mockedWidth = ref(400)
  mockedHeight = ref(200)
  vi.mocked(useElementSize).mockImplementation(() => ({
    width: mockedWidth,
    height: mockedHeight,
    stop: vi.fn(),
  }))
  mockedItemHeight = 100
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      return this.hasAttribute('data-virtual-grid-item')
        ? new DOMRect(0, 0, 100, mockedItemHeight)
        : new DOMRect()
    },
  )
})

function gridOf(cols: number) {
  return {
    display: 'grid',
    gridTemplateColumns: Array.from({ length: cols }, () => '100px').join(' '),
  }
}

function createItems(count: number): TestItem[] {
  return Array.from({ length: count }, (_, i) => ({
    key: `item-${i}`,
    name: `Item ${i}`,
  }))
}

describe('VirtualGrid', () => {
  const defaultGridStyle = gridOf(4)

  it.for([
    {
      identity: 'id fallback',
      first: { id: 'alpha', name: 'Alpha' },
      second: { id: 'beta', name: 'Beta' },
      updatedFirst: { id: 'alpha', name: 'Alpha' },
    },
    {
      identity: 'explicit key before id',
      first: { key: 'alpha', id: 'shared', name: 'Alpha' },
      second: { key: 'beta', id: 'shared', name: 'Beta' },
      updatedFirst: { key: 'alpha', id: 'shared', name: 'Alpha' },
    },
    {
      identity: 'empty explicit key',
      first: { key: '', id: 'old-alpha', name: 'Alpha' },
      second: { key: 'beta', id: 'beta', name: 'Beta' },
      updatedFirst: { key: '', id: 'new-alpha', name: 'Alpha' },
    },
  ])(
    'retains edited row state after reordering with $identity',
    async ({ first, second, updatedFirst }) => {
      const { rerender } = render(VirtualGrid, {
        props: {
          items: [first, second],
          gridStyle: defaultGridStyle,
        },
        slots: {
          item: '<template #item="{ item }"><input :aria-label="item.name" /></template>',
        },
      })

      await userEvent.type(
        screen.getByRole('textbox', { name: 'Alpha' }),
        'Edited Alpha',
      )
      await rerender({ items: [second, updatedFirst] })

      expect(screen.getByRole('textbox', { name: 'Alpha' })).toHaveValue(
        'Edited Alpha',
      )
      expect(screen.getByRole('textbox', { name: 'Beta' })).toHaveValue('')
    },
  )

  function renderedNames() {
    return screen.queryAllByText(/^Item \d+$/).map((el) => el.textContent)
  }

  function firstScreenOf(cols: number) {
    return createItems(2 * cols).map((item) => item.name)
  }

  it.for([1, 3, 4])(
    'shows the first screen of a %i-column grid in order, without the end of the list',
    async (cols) => {
      render(VirtualGrid, {
        props: { items: createItems(40), gridStyle: gridOf(cols) },
        slots: {
          item: `<template #item="{ item }"><div>{{ item.name }}</div></template>`,
        },
      })

      await nextTick()
      await nextTick()

      const firstScreen = firstScreenOf(cols)
      expect(renderedNames().slice(0, firstScreen.length)).toEqual(firstScreen)
      expect(renderedNames()).not.toContain('Item 39')
    },
  )

  it('gives each slot the index of the item it shows', async () => {
    render(VirtualGrid, {
      props: { items: createItems(20), gridStyle: gridOf(3) },
      slots: {
        item: `<template #item="{ item, index }"><span>{{ index }}:{{ item.name }}</span></template>`,
      },
    })

    await nextTick()
    await nextTick()

    const entries = screen.getAllByText(/^\d+:Item \d+$/)
    expect(entries.length).toBeGreaterThan(0)
    for (const entry of entries) {
      const [index, name] = entry.textContent.split(':')
      expect(name).toBe(`Item ${index}`)
    }
  })

  it('renders empty when no items provided', async () => {
    render(VirtualGrid, {
      props: {
        items: [],
        gridStyle: defaultGridStyle,
      },
      slots: {
        item: `<template #item="{ item }">
          <div class="test-item">{{ item.name }}</div>
        </template>`,
      },
    })

    await nextTick()

    const renderedItems = screen.queryAllByText(/^Item \d+$/)
    expect(renderedItems.length).toBe(0)
  })

  it('shows a fuller first screen when the grid style adds columns', async () => {
    const { rerender } = render(VirtualGrid, {
      props: { items: createItems(40), gridStyle: gridOf(2) },
      slots: {
        item: `<template #item="{ item }"><div>{{ item.name }}</div></template>`,
      },
    })

    await nextTick()
    await nextTick()
    expect(renderedNames()).not.toContain('Item 7')

    await rerender({ gridStyle: gridOf(4) })
    await nextTick()

    const firstScreen = firstScreenOf(4)
    expect(renderedNames().slice(0, firstScreen.length)).toEqual(firstScreen)
  })
})

const TILE_HEIGHT = 190
const PANEL_WIDTH = 414
const PANEL_HEIGHT = 700
const LIBRARY_SIZE = 2000

function isAudio(index: number): boolean {
  return index % 100 === 0
}

function createLibrary(): TestItem[] {
  return Array.from({ length: LIBRARY_SIZE }, (_, i) => ({
    key: `asset-${i}`,
    name: `asset-${i}`,
  }))
}

describe('VirtualGrid scrolled deep into a large library', () => {
  const gridStyle = gridOf(3)

  function renderLibrary(items: TestItem[]) {
    return render(VirtualGrid, {
      props: {
        items,
        gridStyle,
        defaultItemHeight: TILE_HEIGHT,
        bufferRows: 1,
      },
      attrs: { 'data-testid': 'virtual-grid' },
      slots: {
        item: `<template #item="{ item }">
          <div>{{ item.name }}</div>
        </template>`,
      },
      container: document.body.appendChild(document.createElement('div')),
    })
  }

  function renderedNames() {
    return screen.queryAllByText(/^asset-\d+$/).map((el) => el.textContent)
  }

  beforeEach(() => {
    mockedWidth.value = PANEL_WIDTH
    mockedHeight.value = PANEL_HEIGHT
    mockedItemHeight = TILE_HEIGHT
  })

  async function scrollTo(offset: number) {
    await fireEvent.scroll(screen.getByTestId('virtual-grid'), {
      target: { scrollTop: offset },
    })
  }

  it.for([
    { offset: 20_000, expectedItem: 'asset-312' },
    { offset: 100_000, expectedItem: 'asset-1575' },
  ])(
    'windows onto $expectedItem at offset $offset',
    async ({ offset, expectedItem }) => {
      renderLibrary(createLibrary())
      await nextTick()

      expect(renderedNames().length).toBeLessThan(LIBRARY_SIZE)

      await scrollTo(offset)
      await nextTick()

      expect(renderedNames()).toContain(expectedItem)
      expect(renderedNames()).not.toContain('asset-0')
    },
  )

  it('does not blank when the filtered list shrinks below the scrolled-to index', async () => {
    const { rerender } = renderLibrary(createLibrary())
    await nextTick()

    await scrollTo(20_000)
    await nextTick()

    const audioOnly = createLibrary().filter((_, i) => isAudio(i))
    await rerender({ items: audioOnly })
    await nextTick()
    await fireEvent.scroll(screen.getByTestId('virtual-grid'))
    await nextTick()

    expect(renderedNames().length).toBeGreaterThan(0)
  })

  it('does not blank when the column count grows while scrolled deep', async () => {
    const { rerender } = renderLibrary(createLibrary())
    await nextTick()

    await scrollTo(100_000)
    await nextTick()

    mockedWidth.value = PANEL_WIDTH * 2
    await rerender({ gridStyle: gridOf(6) })
    await nextTick()

    expect(renderedNames().length).toBeGreaterThan(0)
  })

  it('recovers when the filtered list shrinks to empty, then grows again', async () => {
    const { rerender } = renderLibrary(createLibrary())
    await nextTick()

    await scrollTo(100_000)
    await nextTick()

    await rerender({ items: [] })
    await nextTick()
    await fireEvent.scroll(screen.getByTestId('virtual-grid'))
    await nextTick()

    expect(renderedNames().length).toBe(0)

    const fullLibrary = createLibrary()
    await rerender({ items: fullLibrary })
    await nextTick()
    await fireEvent.scroll(screen.getByTestId('virtual-grid'))
    await nextTick()

    expect(renderedNames().length).toBeGreaterThan(0)
  })
})
