import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { injectTreeRootContext } from 'reka-ui'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useSubgraphStore } from '@/stores/subgraphStore'
import type { RenderedTreeExplorerNode } from '@/types/treeExplorerTypes'

import TreeExplorerV2 from './TreeExplorerV2.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: { delete: 'Delete', edit: 'Edit' },
      icon: { bookmark: 'Bookmark' },
      sideToolbar: {
        nodeLibraryTab: {
          sections: {
            favoriteNode: 'Add to favorites',
            unfavoriteNode: 'Remove from favorites',
          },
        },
      },
    },
  },
})

const nodeDef = new ComfyNodeDefImpl({
  name: 'TestNode',
  display_name: 'Test Node',
  category: 'test',
  input: {},
  output: [],
  output_name: [],
  output_is_list: [],
  output_node: false,
  python_module: 'nodes',
  description: '',
})

const node: RenderedTreeExplorerNode<ComfyNodeDefImpl> = {
  key: 'test-node',
  label: 'Test Node',
  type: 'node',
  icon: 'icon-[comfy--node]',
  totalLeaves: 1,
  data: nodeDef,
}

const root: RenderedTreeExplorerNode<ComfyNodeDefImpl> = {
  key: 'root',
  label: 'Root',
  type: 'folder',
  icon: 'icon-[lucide--folder]',
  totalLeaves: 1,
  children: [node],
}

const TreeVirtualizerStub = defineComponent({
  inheritAttrs: false,
  props: {
    estimateSize: { type: Number, required: true },
    textContent: { type: Function, required: true },
  },
  setup(_, { slots }) {
    const tree = injectTreeRootContext()
    return () => slots.default?.({ item: tree.expandedItems.value[0] })
  },
})

async function renderTree() {
  render(TreeExplorerV2, {
    global: {
      plugins: [i18n],
      stubs: { TreeVirtualizer: TreeVirtualizerStub },
    },
    props: { root, showContextMenu: true },
  })
  await nextTick()
  const treeItem = screen.getByRole('treeitem', { name: /Test Node/ })
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const user = userEvent.setup({
    advanceTimers: vi.advanceTimersByTime,
    delay: 1,
  })
  await user.pointer({
    keys: '[TouchA>]',
    target: treeItem,
    coords: { x: 20, y: 20 },
  })
  return { treeItem, user }
}

describe('TreeExplorerV2 touch context menu', () => {
  it('opens after a stationary long press', async () => {
    await renderTree()
    await vi.advanceTimersByTimeAsync(700)

    expect(
      screen.getByRole('menuitem', { name: 'Add to favorites' }),
    ).toBeInTheDocument()
  })

  it('stays closed after a short touch', async () => {
    const { treeItem, user } = await renderTree()

    await vi.advanceTimersByTimeAsync(350)
    await user.pointer({ keys: '[/TouchA]', target: treeItem })
    await vi.advanceTimersByTimeAsync(700)

    expect(
      screen.queryByRole('menuitem', { name: 'Add to favorites' }),
    ).not.toBeInTheDocument()
  })

  it('stays closed when the touch moves before the delay', async () => {
    const { treeItem, user } = await renderTree()

    await user.pointer({
      pointerName: 'TouchA',
      target: treeItem,
      coords: { x: 40, y: 40 },
    })
    await vi.advanceTimersByTimeAsync(700)

    expect(
      screen.queryByRole('menuitem', { name: 'Add to favorites' }),
    ).not.toBeInTheDocument()
  })
})

function makeNode(
  name: string,
  label: string,
): RenderedTreeExplorerNode<ComfyNodeDefImpl> {
  return {
    key: name,
    label,
    type: 'node',
    icon: 'icon-[comfy--node]',
    totalLeaves: 1,
    data: new ComfyNodeDefImpl({
      name,
      display_name: label,
      category: 'test',
      input: {},
      output: [],
      output_name: [],
      output_is_list: [],
      output_node: false,
      python_module: 'nodes',
      description: '',
    }),
  }
}

function stubMissingJsdomLayoutSoVirtualizerRendersRows() {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300)
  onTestFinished(() => {
    vi.restoreAllMocks()
  })
}

type MediaListener = {
  query: string
  callback: (event: MediaQueryListEvent) => void
}

function stubMatchMedia(initial: (query: string) => boolean) {
  let matches = initial
  const listeners = new Set<MediaListener>()
  const matchMedia = vi.fn((query: string) => ({
    get matches() {
      return matches(query)
    },
    media: query,
    onchange: null,
    addListener: (callback: (event: MediaQueryListEvent) => void) => {
      listeners.add({ query, callback })
    },
    removeListener: (callback: (event: MediaQueryListEvent) => void) => {
      listeners.forEach((entry) => {
        if (entry.callback === callback) listeners.delete(entry)
      })
    },
    addEventListener: (
      _type: string,
      callback: (event: MediaQueryListEvent) => void,
    ) => {
      listeners.add({ query, callback })
    },
    removeEventListener: (
      _type: string,
      callback: (event: MediaQueryListEvent) => void,
    ) => {
      listeners.forEach((entry) => {
        if (entry.callback === callback) listeners.delete(entry)
      })
    },
    dispatchEvent: vi.fn(),
  }))
  vi.stubGlobal('matchMedia', matchMedia)
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  return (next: (query: string) => boolean) => {
    matches = next
    listeners.forEach(({ query, callback }) =>
      callback({
        matches: matches(query),
        media: query,
      } as MediaQueryListEvent),
    )
  }
}

describe('TreeExplorerV2 typeahead', () => {
  it('moves focus to the item whose label starts with the typed key', async () => {
    stubMissingJsdomLayoutSoVirtualizerRendersRows()
    const errors: unknown[] = []
    const typeaheadRoot: RenderedTreeExplorerNode<ComfyNodeDefImpl> = {
      key: 'root',
      label: 'Root',
      type: 'folder',
      icon: 'icon-[lucide--folder]',
      totalLeaves: 2,
      children: [
        makeNode('Alpha', 'Alpha Node'),
        makeNode('Beta', 'Beta Node'),
      ],
    }
    render(TreeExplorerV2, {
      global: {
        plugins: [i18n],
        config: { errorHandler: (err) => errors.push(err) },
      },
      props: { root: typeaheadRoot },
    })
    const user = userEvent.setup()

    const alpha = await screen.findByRole('treeitem', { name: /Alpha Node/ })
    alpha.focus()
    await user.keyboard('b')

    expect(errors).toEqual([])

    await vi.waitFor(() => {
      expect(screen.getByRole('treeitem', { name: /Beta Node/ })).toHaveFocus()
    })
    expect(errors).toEqual([])
  })
})

describe('TreeExplorerV2 virtual row sizing', () => {
  it('recalculates row offsets when crossing the md breakpoint', async () => {
    stubMissingJsdomLayoutSoVirtualizerRendersRows()
    const setMatches = stubMatchMedia((query) => query.includes('768px'))
    const sizedRoot: RenderedTreeExplorerNode<ComfyNodeDefImpl> = {
      key: 'root',
      label: 'Root',
      type: 'folder',
      icon: 'icon-[lucide--folder]',
      totalLeaves: 2,
      children: [
        makeNode('Alpha', 'Alpha Node'),
        makeNode('Beta', 'Beta Node'),
      ],
    }
    render(TreeExplorerV2, {
      global: { plugins: [i18n] },
      props: { root: sizedRoot },
    })

    await screen.findByRole('treeitem', { name: /Alpha Node/ })
    await nextTick()
    const rowTops = () =>
      screen
        .getAllByRole('treeitem')
        .map((row) => row.style.transform)
        .sort()
    expect(rowTops()).toEqual(['translateY(0px)', 'translateY(56px)'])

    setMatches(() => false)
    await nextTick()
    await vi.waitFor(() =>
      expect(rowTops()).toEqual(['translateY(0px)', 'translateY(36px)']),
    )
  })
})

describe('TreeExplorerV2 context menu order', () => {
  function readMenuEntries(menu: HTMLElement): string[] {
    const separators = new Set(within(menu).queryAllByRole('separator'))
    return [...within(menu).queryAllByRole('menuitem'), ...separators]
      .sort((a, b) =>
        a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
          ? -1
          : 1,
      )
      .map((el) => (separators.has(el) ? '---' : el.textContent.trim()))
  }

  async function openContextMenu() {
    render(TreeExplorerV2, {
      global: {
        plugins: [i18n],
        stubs: { TreeVirtualizer: TreeVirtualizerStub },
      },
      props: { root, showContextMenu: true },
    })
    await nextTick()
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('treeitem', { name: /Test Node/ }),
    })
    return screen.findByRole('menu')
  }

  it('places Delete last after a separator for user blueprints', async () => {
    vi.spyOn(useSubgraphStore(), 'isUserBlueprint').mockReturnValue(true)

    const menu = await openContextMenu()

    expect(readMenuEntries(menu)).toEqual([
      'Add to favorites',
      '---',
      'Edit',
      'Delete',
    ])
  })

  it('omits the separator when Delete is hidden', async () => {
    vi.spyOn(useSubgraphStore(), 'isUserBlueprint').mockReturnValue(false)

    const menu = await openContextMenu()

    expect(readMenuEntries(menu)).toEqual(['Add to favorites'])
  })
})
