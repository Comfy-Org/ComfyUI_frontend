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

const FULL_PAGE_SCROLL_HEIGHT = 4_000
const VIEWPORT_HEIGHT = 400

function isGridScroller(element: HTMLElement): boolean {
  return element.classList.contains('overflow-y-auto')
}

function visibleEntry(target: Element): IntersectionObserverEntry {
  const bounds = target.getBoundingClientRect()
  return {
    boundingClientRect: bounds,
    intersectionRatio: 1,
    intersectionRect: bounds,
    isIntersecting: true,
    rootBounds: null,
    target,
    time: 0
  }
}

class ImmediateVisibilityObserver implements IntersectionObserver {
  readonly root: Element | Document | null = null
  readonly rootMargin = ''
  readonly scrollMargin = ''
  readonly thresholds: readonly number[] = [0]

  constructor(private readonly callback: IntersectionObserverCallback) {}

  observe(target: Element): void {
    this.callback([visibleEntry(target)], this)
  }

  unobserve(): void {}

  disconnect(): void {}

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }
}

describe('VirtualGrid loading more when the rendered list shrinks', () => {
  const gridStyle = {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, 1fr)',
    gap: '1rem'
  }
  let scrollHeight = FULL_PAGE_SCROLL_HEIGHT

  beforeEach(() => {
    scrollHeight = FULL_PAGE_SCROLL_HEIGHT
    mockedWidth.value = VIEWPORT_HEIGHT
    mockedHeight.value = VIEWPORT_HEIGHT
    vi.stubGlobal('IntersectionObserver', ImmediateVisibilityObserver)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(
      function (this: HTMLElement) {
        return isGridScroller(this) ? VIEWPORT_HEIGHT : 0
      }
    )
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(
      function (this: HTMLElement) {
        return isGridScroller(this) ? scrollHeight : 0
      }
    )
  })

  it.for([
    {
      behavior: 'requests the next page when a search leaves the grid empty',
      canLoadMore: true,
      nextCount: 0,
      nextScrollHeight: 0,
      calls: 1
    },
    {
      behavior:
        'requests the next page when one result no longer fills the grid',
      canLoadMore: true,
      nextCount: 1,
      nextScrollHeight: 80,
      calls: 1
    },
    {
      behavior:
        'does not request a page when the grid shrinks and nothing more exists',
      canLoadMore: false,
      nextCount: 0,
      nextScrollHeight: 0,
      calls: 0
    },
    {
      behavior:
        'does not request a page when the filtered grid still fills the viewport',
      canLoadMore: true,
      nextCount: 40,
      nextScrollHeight: FULL_PAGE_SCROLL_HEIGHT,
      calls: 0
    },
    {
      behavior:
        'requests the next page when multiple rows still do not fill the viewport',
      canLoadMore: true,
      nextCount: 6,
      nextScrollHeight: 200,
      calls: 1
    }
  ])(
    '$behavior',
    async ({ canLoadMore, nextCount, nextScrollHeight, calls }) => {
      const onLoadMore = vi.fn()
      const { rerender } = render(VirtualGrid, {
        props: {
          items: createItems(100),
          gridStyle,
          defaultItemHeight: 100,
          defaultItemWidth: 100,
          bufferRows: 0,
          maxColumns: 4,
          canLoadMore,
          onLoadMore
        },
        slots: {
          item: `<template #item="{ item }">
            <div>{{ item.name }}</div>
          </template>`
        },
        container: document.body.appendChild(document.createElement('div'))
      })

      await nextTick()
      await nextTick()
      expect(onLoadMore).not.toHaveBeenCalled()

      scrollHeight = nextScrollHeight
      await rerender({ items: createItems(nextCount) })
      await nextTick()
      await nextTick()

      expect(onLoadMore).toHaveBeenCalledTimes(calls)
    }
  )
})
