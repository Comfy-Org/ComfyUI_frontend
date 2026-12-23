import userEvent from '@testing-library/user-event'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import TreeExplorer from '@/components/common/TreeExplorer.vue'
import type { TreeExplorerNode } from '@/types/treeExplorerTypes'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: {
        delete: 'Delete',
        newFolder: 'New Folder',
        rename: 'Rename',
      },
    },
  },
})

async function submitRename(
  handleRename: NonNullable<TreeExplorerNode['handleRename']>,
  handleError = vi.fn(),
) {
  const root: TreeExplorerNode = {
    key: 'root',
    label: 'Root',
    children: [
      {
        key: 'child',
        label: 'Original name',
        leaf: true,
        handleError,
        handleRename,
      },
    ],
  }

  render(TreeExplorer, {
    props: { expandedKeys: {}, root },
    global: { plugins: [i18n] },
  })

  const user = userEvent.setup()
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('treeitem', { name: 'Original name' }),
  })
  await user.click(await screen.findByText('Rename'))
  const textbox = await screen.findByRole('textbox')
  await user.clear(textbox)
  await user.type(textbox, 'Renamed name')
  await fireEvent.blur(textbox)
}

describe('TreeExplorer', () => {
  it('closes the label editor after renaming succeeds', async () => {
    let finishRename: () => void = () => {}
    const handleRename = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRename = resolve
        }),
    )
    await submitRename(handleRename)

    expect(handleRename).toHaveBeenCalledWith('Renamed name')
    expect(screen.getByRole('textbox')).toBeInTheDocument()

    finishRename()
    await waitFor(() =>
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument(),
    )
  })

  it('closes the label editor when renaming fails', async () => {
    const handleError = vi.fn()
    const handleRename = vi.fn().mockRejectedValue(new Error('rename failed'))
    await submitRename(handleRename, handleError)

    expect(handleRename).toHaveBeenCalledWith('Renamed name')
    await waitFor(() => expect(handleError).toHaveBeenCalledOnce())
    await nextTick()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })
})

const root: TreeExplorerNode = {
  key: 'root',
  label: 'Root',
  leaf: false,
  children: [
    {
      key: 'folder',
      label: 'Folder',
      leaf: false,
      children: [{ key: 'leaf', label: 'Leaf', leaf: true }],
    },
  ],
}

function renderHarness(
  treeRoot: TreeExplorerNode,
  {
    expandedKeys = ref<Record<string, boolean>>({}),
    oneWayExpandedKeys = false,
    selectionKeys = ref<Record<string, boolean>>(),
    withPreview = false,
  } = {},
) {
  const explorer = ref<{ addFolderCommand: (targetNodeKey: string) => void }>()
  const expandedKeysBinding = oneWayExpandedKeys
    ? ':expanded-keys'
    : 'v-model:expanded-keys'
  render(
    defineComponent({
      components: { TreeExplorer },
      setup: () => ({ root: treeRoot, explorer, expandedKeys, selectionKeys }),
      template: `
        <TreeExplorer
          ref="explorer"
          ${expandedKeysBinding}="expandedKeys"
          v-model:selection-keys="selectionKeys"
          :root="root"
          aria-label="Files"
        >
          ${withPreview ? '<template #preview="{ node }">Preview of {{ node.label }}</template>' : ''}
        </TreeExplorer>
      `,
    }),
    {
      global: {
        plugins: [
          createI18n({
            legacy: false,
            locale: 'en',
            missingWarn: false,
            messages: { en: {} },
          }),
        ],
      },
    },
  )
  return { explorer }
}

describe('TreeExplorer', () => {
  it('toggles a folder from its chevron', async () => {
    const user = userEvent.setup()
    renderHarness(root)
    const folder = screen.getByRole('treeitem', { name: 'Folder' })
    const chevron = within(folder).getByRole('button', { hidden: true })

    await user.click(chevron)

    expect(folder).toHaveAttribute('aria-expanded', 'true')
    expect(folder).toHaveAttribute('data-tree-node-type', 'folder')
    const leaf = screen.getByRole('treeitem', { name: 'Leaf' })
    expect(leaf).toHaveAttribute('data-tree-node-type', 'node')
    expect(leaf).toHaveAttribute('data-parent-label', 'Folder')

    await user.click(chevron)

    expect(folder).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.queryByRole('treeitem', { name: 'Leaf' }),
    ).not.toBeInTheDocument()
  })

  it('names a row by its label without its badge', () => {
    renderHarness(root)

    const folder = screen.getByRole('treeitem', { name: 'Folder' })

    expect(within(folder).getByText('1')).toBeInTheDocument()
  })

  it('draws an icon image over the node icon', () => {
    renderHarness({
      key: 'root',
      label: 'Root',
      children: [
        {
          key: 'model',
          label: 'Model',
          leaf: true,
          icon: 'pi pi-file',
          getIconImage: () => '/preview.webp',
        },
      ],
    })

    const row = screen.getByRole('treeitem', { name: 'Model' })

    expect(within(row).getByTestId('tree-node-icon-image')).toHaveStyle({
      backgroundImage: 'url(/preview.webp)',
    })
  })

  it('previews only the hovered leaf', async () => {
    const user = userEvent.setup()
    renderHarness(root, {
      expandedKeys: ref({ folder: true }),
      withPreview: true,
    })

    await user.hover(screen.getByRole('treeitem', { name: 'Folder' }))
    expect(screen.queryByText(/Preview of/)).not.toBeInTheDocument()

    await user.hover(screen.getByRole('treeitem', { name: 'Leaf' }))
    expect(screen.getByText('Preview of Leaf')).toBeInTheDocument()

    await user.unhover(screen.getByRole('treeitem', { name: 'Leaf' }))
    expect(screen.queryByText(/Preview of/)).not.toBeInTheDocument()
  })

  it('selects a clicked row when the selection is bound', async () => {
    const user = userEvent.setup()
    const selectionKeys = ref<Record<string, boolean>>({})
    renderHarness(root, { selectionKeys })
    const folder = screen.getByRole('treeitem', { name: 'Folder' })

    await user.click(folder)

    expect(folder).toHaveAttribute('aria-selected', 'true')
    expect(selectionKeys.value).toEqual({ folder: true })
  })

  it('lets a folder click handler own expansion', async () => {
    const user = userEvent.setup()
    const handleFolderClick = vi.fn()
    renderHarness({
      ...root,
      children: root.children?.map((node) => ({
        ...node,
        handleClick: handleFolderClick,
      })),
    })
    const folder = screen.getByRole('treeitem', { name: 'Folder' })

    await user.click(folder)

    expect(handleFolderClick).toHaveBeenCalledOnce()
    expect(folder).toHaveAttribute('aria-selected', 'false')
    expect(
      screen.queryByRole('treeitem', { name: 'Leaf' }),
    ).not.toBeInTheDocument()
  })

  it('expands the target of a new folder after a chevron toggle when expansion is bound one way', async () => {
    const user = userEvent.setup()
    const { explorer } = renderHarness(
      {
        ...root,
        children: [
          {
            key: 'alpha',
            label: 'Alpha',
            leaf: false,
            handleAddFolder: vi.fn(),
            children: [{ key: 'alpha/x', label: 'Xleaf', leaf: true }],
          },
          {
            key: 'bravo',
            label: 'Bravo',
            leaf: false,
            children: [{ key: 'bravo/y', label: 'Yleaf', leaf: true }],
          },
        ],
      },
      { oneWayExpandedKeys: true },
    )
    const bravo = screen.getByRole('treeitem', { name: 'Bravo' })
    await user.click(within(bravo).getByRole('button', { hidden: true }))
    expect(bravo).toHaveAttribute('aria-expanded', 'true')

    explorer.value?.addFolderCommand('alpha')
    await nextTick()

    expect(screen.getByRole('treeitem', { name: 'Alpha' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    expect(screen.getByRole('treeitem', { name: 'Xleaf' })).toBeInTheDocument()
    expect(screen.getByRole('textbox')).toBeInTheDocument()
  })

  it('keeps a folder without loaded children expandable from the keyboard', async () => {
    const user = userEvent.setup()
    renderHarness({
      ...root,
      children: [{ key: 'unloaded', label: 'Unloaded', leaf: false }],
    })
    const folder = screen.getByRole('treeitem', { name: 'Unloaded' })

    expect(folder).toHaveAttribute('aria-expanded', 'false')
    folder.focus()
    await user.keyboard('{ArrowRight}')

    expect(folder).toHaveAttribute('aria-expanded', 'true')
  })

  describe('context menu order', () => {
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

    async function openContextMenuOn(name: string) {
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      await user.pointer({
        keys: '[MouseRight]',
        target: screen.getByRole('treeitem', { name }),
      })
      return screen.findByRole('menu')
    }

    it('places Delete last after a separator when other items precede it', async () => {
      renderHarness({
        key: 'root',
        label: 'Root',
        children: [
          {
            key: 'folder',
            label: 'Folder',
            leaf: false,
            handleAddFolder: vi.fn(),
            handleRename: vi.fn(),
            handleDelete: vi.fn(),
            contextMenuItems: [
              { label: 'Insert', command: vi.fn() },
              { label: 'Duplicate', command: vi.fn() },
            ],
          },
        ],
      })

      const menu = await openContextMenuOn('Folder')

      expect(readMenuEntries(menu)).toEqual([
        'g.newFolder',
        'g.rename',
        'Insert',
        'Duplicate',
        '---',
        'g.delete',
      ])
    })

    it('omits a leading separator when Delete is the only visible item', async () => {
      renderHarness({
        key: 'root',
        label: 'Root',
        children: [
          {
            key: 'blueprint',
            label: 'Blueprint',
            leaf: true,
            handleDelete: vi.fn(),
            contextMenuItems: [
              { label: 'Hidden', visible: false, command: vi.fn() },
            ],
          },
        ],
      })

      const menu = await openContextMenuOn('Blueprint')

      expect(readMenuEntries(menu)).toEqual(['g.delete'])
    })

    it('omits a trailing separator when Delete is not available', async () => {
      renderHarness({
        key: 'root',
        label: 'Root',
        children: [
          {
            key: 'temp',
            label: 'Temporary',
            leaf: true,
            handleRename: vi.fn(),
            contextMenuItems: [{ label: 'Duplicate', command: vi.fn() }],
          },
        ],
      })

      const menu = await openContextMenuOn('Temporary')

      expect(readMenuEntries(menu)).toEqual(['g.rename', 'Duplicate'])
    })
  })
})
