import type { AssetItem } from '@comfyorg/assets-core/schema'
import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import AssetsSidebarTab from '@/platform/assets/components/sidebar/AssetsSidebarTab.vue'
import { useAssetSelection } from '@/platform/assets/composables/useAssetSelection'
import { useMediaAssetActions } from '@/platform/assets/composables/useMediaAssetActions'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useMediaAssetFilterStore } from '@/platform/assets/stores/useMediaAssetFilterStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { PROJECT_ITEM_NOT_FOUND_DIALOG_KEY } from '@/platform/workspace/projects/projectDialogKeys'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { api } from '@/scripts/api'
import { openHdrViewer } from '@/services/hdrViewerService'
import { useDialogStore } from '@/stores/dialogStore'
import { mockPagedList } from '@/utils/__tests__/pagedListUtils'
import { pagedItems } from '@/utils/pagedList'

const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => distribution)

beforeEach(() => {
  distribution.isCloud = false
  const store = useAssetsStore()
  Object.assign(store, {
    outputAssets: mockPagedList<AssetItem>({
      items: [folderAsset],
      loadMore: vi.fn(async () => false),
    }),
  })
  vi.spyOn(store.inputAssets, 'loadNew').mockResolvedValue(undefined)
  vi.spyOn(store.inputAssets, 'loadMore').mockResolvedValue(false)
})

const folderAsset = {
  id: 'multi-output',
  name: 'multi-output.png',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  tags: ['output'],
  user_metadata: {
    jobId: 'multi-output-job',
    nodeId: '1',
    subfolder: '',
    outputCount: 2,
  },
}

vi.mock<unknown>(
  import('@/platform/assets/composables/useAssetGridSelection'),
  async () => {
    const { ref } = await import('vue')
    return {
      useAssetGridSelection: () => ({ marqueeStyle: ref(null) }),
    }
  },
)

vi.mock<unknown>(
  import('@/platform/assets/composables/useAssetSelection'),
  async () => {
    const { ref } = await import('vue')

    return {
      useAssetSelection: vi.fn(() => ({
        isSelected: vi.fn(() => false),
        selectedIds: ref(new Set<string>()),
        handleAssetClick: vi.fn(),
        selectAll: vi.fn(),
        setSelectedIds: vi.fn(),
        hasSelection: ref(false),
        clearSelection: vi.fn(),
        getSelectedAssets: vi.fn(() => []),
        reconcileSelection: vi.fn(),
        getOutputCount: vi.fn(() => 2),
        getTotalOutputCount: vi.fn(() => 0),
        activate: vi.fn(),
        deactivate: vi.fn(),
      })),
    }
  },
)

vi.mock(import('@/platform/assets/composables/useMediaAssetActions'))

vi.mock(import('@/platform/assets/adapters/outputAssetResolver'))

vi.mock(import('@/services/hdrViewerService'))
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@comfyorg/telemetry/reportError'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      assetBrowser: { jobId: 'Job ID' },
      g: { copyJobId: 'Copy Job ID' },
      projects: {
        assetsVisibilityNotice:
          'Everyone with access to this project can see media uploaded or generated here.',
        assetOpenError: "Couldn't open this item",
        errors: {
          unknown: 'Something went wrong. Try again.',
        },
      },
      sideToolbar: {
        backToAssets: 'Back to all assets',
        closeSidebar: 'Close sidebar',
        mediaAssets: { title: 'Media Assets' },
        labels: { generated: 'Generated', imported: 'Imported' },
      },
    },
  },
})

const sidebarTabTemplateStub = {
  props: ['title'],
  template: `
    <section>
      <h2 v-if="title">{{ title }}</h2>
      <div data-testid="folder-title"><slot name="alt-title" /></div>
      <div data-testid="folder-controls"><slot name="header" /></div>
      <slot name="body" />
    </section>
  `,
}

const assetsGridStub = {
  props: ['assets'],
  emits: ['output-count-click', 'context-menu', 'zoom'],
  methods: { pagedItems },
  template: `
    <div data-testid="assets-grid">
      <button
        aria-label="Enter output folder"
        @click="$emit('output-count-click', pagedItems(assets)[0])"
        @contextmenu.prevent="$emit('context-menu', $event, pagedItems(assets)[0])"
      />
      <button aria-label="Zoom" @click="$emit('zoom', pagedItems(assets)[0])" />
      <ul aria-label="Shown assets">
        <li v-for="asset in pagedItems(assets)" :key="asset.id">{{ asset.name }}</li>
      </ul>
    </div>
  `,
}

const mediaLightboxStub = {
  props: ['allGalleryItems', 'activeIndex'],
  template: `<div data-testid="lightbox-url" :data-display-name="String(allGalleryItems[activeIndex]?.filenameIsDisplayName)">{{ allGalleryItems[activeIndex]?.url }}</div>`,
}

const assetDetailsModalStub = {
  props: ['asset'],
  emits: ['openControls', 'delete', 'close'],
  template: `<div data-testid="details-modal-asset">{{ asset?.name }}</div>
    <button v-if="asset" @click="$emit('openControls', asset)">Controls</button>
    <button v-if="asset" @click="$emit('delete', asset)">Delete</button>
    <button v-if="asset" @click="$emit('close')">Close details</button>`,
}

function renderTab({
  realTemplate = false,
  realList = false,
  sortable = false,
  searchable = false,
  realModal = false,
} = {}) {
  return render(AssetsSidebarTab, {
    global: {
      plugins: [i18n],
      stubs: {
        ...(realTemplate ? {} : { SidebarTabTemplate: sidebarTabTemplateStub }),
        AssetsSidebarGridView: assetsGridStub,
        AssetsSidebarListView: !realList,
        MediaAssetFilterBar: realList
          ? {
              emits: ['update:viewMode'],
              template:
                "<button @click=\"$emit('update:viewMode', 'list')\">List view</button>",
            }
          : sortable
            ? {
                emits: ['update:sortBy'],
                template:
                  "<button @click=\"$emit('update:sortBy', 'oldest')\">Oldest first</button>",
              }
            : searchable
              ? {
                  props: ['searchQuery', 'showFilters'],
                  emits: ['update:searchQuery'],
                  template: `
                    <input aria-label="Search" :value="searchQuery" @input="$emit('update:searchQuery', $event.target.value)" />
                    <button v-if="showFilters">Filter by</button>
                  `,
                }
              : true,
        VirtualGrid: {
          props: ['items', 'canLoadMore', 'onLoadMore'],
          template: `
            <div>
              <slot v-for="item in items" :key="item.key" name="item" :item="item" />
              <button :disabled="!canLoadMore" @click="onLoadMore()">Load more</button>
            </div>
          `,
        },
        MediaAssetSelectionBar: true,
        MediaLightbox: mediaLightboxStub,
        ...(realModal ? {} : { AssetDetailsModal: assetDetailsModalStub }),
      },
    },
  })
}

function enableFlags(...keys: string[]) {
  for (const key of keys) localStorage.setItem(`ff:${key}`, 'true')
  onTestFinished(() => {
    for (const key of keys) localStorage.removeItem(`ff:${key}`)
  })
}

it('keeps pagination mounted when more assets can be loaded', () => {
  const { outputAssets } = useAssetsStore()
  outputAssets.items = []
  outputAssets.hasMore = true

  renderTab()

  expect(screen.getByTestId('assets-grid')).toBeVisible()
})

describe('AssetsSidebarTab folder navigation', () => {
  it('does not page global history from a completed folder list and resumes paging after leaving', async () => {
    onTestFinished(() =>
      localStorage.removeItem('Comfy.Assets.Sidebar.ViewMode'),
    )
    const { outputAssets } = useAssetsStore()
    outputAssets.hasMore = true
    vi.mocked(resolveOutputAssetItems).mockResolvedValue([folderAsset])
    renderTab({ realList: true })

    await userEvent.click(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'List view' }))

    expect(await screen.findByText('multi-output.png')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(outputAssets.loadMore).not.toHaveBeenCalled()

    await userEvent.click(
      screen.getByRole('button', { name: 'Back to all assets' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(outputAssets.loadMore).toHaveBeenCalledOnce()
  })

  it('places accessible folder actions beside the job ID', async () => {
    vi.mocked(resolveOutputAssetItems).mockResolvedValue([folderAsset])
    renderTab()
    await userEvent.click(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )

    const folderTitle = screen.getByTestId('folder-title')
    const backButton = within(folderTitle).getByRole('button', {
      name: 'Back to all assets',
    })
    within(folderTitle).getByRole('button', {
      name: 'Copy Job ID',
    })
    const jobId = within(folderTitle).getByText('multi-output-job')

    expect(backButton).not.toHaveTextContent(/\S/)
    expect(jobId).toBeVisible()
    expect(screen.getByTestId('folder-controls')).not.toHaveTextContent(
      'Back to all assets',
    )

    await userEvent.click(backButton)
    expect(screen.getByText('Media Assets')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Back to all assets' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByText('multi-output-job')).not.toBeInTheDocument()
  })

  const siblingOutput = {
    ...folderAsset,
    id: 'multi-output-b',
    name: 'multi-output-b.png',
  }

  function shownAssetNames() {
    return within(screen.getByRole('list', { name: 'Shown assets' }))
      .queryAllByRole('listitem')
      .map((item) => item.textContent.trim())
  }

  type DeleteOutcome = Awaited<
    ReturnType<
      ReturnType<typeof useMediaAssetActions>['deleteAssetsWithOutcome']
    >
  >

  async function deleteFirstOutputInsideFolder({
    assetsEnabled = true,
    outcome = 'success',
  }: { assetsEnabled?: boolean; outcome?: DeleteOutcome } = {}) {
    if (assetsEnabled) {
      localStorage.setItem('ff:assets', 'true')
      onTestFinished(() => localStorage.removeItem('ff:assets'))
    }
    vi.mocked(resolveOutputAssetItems).mockResolvedValue([
      folderAsset,
      siblingOutput,
    ])
    vi.mocked(
      useMediaAssetActions().deleteAssetsWithOutcome,
    ).mockImplementationOnce(async (_, onDeleted) => {
      if (outcome === 'success')
        onDeleted?.(
          new Set([
            assetsEnabled ? folderAsset.id : folderAsset.user_metadata.jobId,
          ]),
        )
      return outcome
    })
    renderTab()
    await userEvent.click(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    await waitFor(() =>
      expect(shownAssetNames()).toEqual([
        'multi-output.png',
        'multi-output-b.png',
      ]),
    )

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.delete',
      }),
    )
  }

  it('stops showing an output deleted from inside an open folder', async () => {
    await deleteFirstOutputInsideFolder()

    expect(
      useMediaAssetActions().deleteAssetsWithOutcome,
    ).toHaveBeenCalledExactlyOnceWith([folderAsset], expect.any(Function))
    await waitFor(() =>
      expect(shownAssetNames()).toEqual(['multi-output-b.png']),
    )
  })

  async function startGroupDeleteAndFolderLoad() {
    localStorage.setItem('ff:assets', 'true')
    onTestFinished(() => localStorage.removeItem('ff:assets'))
    let finishLoad!: (items: AssetItem[]) => void
    vi.mocked(resolveOutputAssetItems).mockReturnValueOnce(
      new Promise((resolve) => {
        finishLoad = resolve
      }),
    )
    let finishDelete!: () => void
    const pending = new Promise<void>((resolve) => {
      finishDelete = resolve
    })
    const remove = vi.mocked(useMediaAssetActions().deleteAssetsWithOutcome)
    remove.mockImplementationOnce(async (_, onDeleted) => {
      await pending
      onDeleted?.(new Set([siblingOutput.id]))
      return 'success'
    })
    renderTab()
    const folder = screen.getByRole('button', { name: 'Enter output folder' })
    await fireEvent.contextMenu(folder)
    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.delete',
      }),
    )
    expect(remove).toHaveBeenCalledOnce()
    await userEvent.click(folder)
    expect(resolveOutputAssetItems).toHaveBeenCalled()
    return {
      load: () => finishLoad([folderAsset, siblingOutput]),
      remove: async () => {
        finishDelete()
        await pending
      },
    }
  }

  it('removes completed children when the folder loads before group deletion finishes', async () => {
    const { load, remove } = await startGroupDeleteAndFolderLoad()
    load()
    await waitFor(() => expect(shownAssetNames()).toHaveLength(2))
    await remove()
    await waitFor(() => expect(shownAssetNames()).toEqual([folderAsset.name]))
  })

  it('removes completed children when the folder loads after group deletion finishes', async () => {
    const { load, remove } = await startGroupDeleteAndFolderLoad()
    await remove()
    load()
    await waitFor(() => expect(shownAssetNames()).toEqual([folderAsset.name]))
  })

  it('keeps a details deletion out of a late folder reload', async () => {
    localStorage.setItem('ff:assets', 'true')
    localStorage.setItem('ff:asset_management', 'true')
    onTestFinished(() => {
      localStorage.removeItem('ff:assets')
      localStorage.removeItem('ff:asset_management')
    })
    const children = [folderAsset, siblingOutput]
    let finishLoad!: (items: AssetItem[]) => void
    vi.mocked(resolveOutputAssetItems)
      .mockResolvedValueOnce(children)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishLoad = resolve
        }),
      )
    let finishDelete!: () => void
    const pending = new Promise<void>((resolve) => {
      finishDelete = resolve
    })
    const remove = vi.mocked(useMediaAssetActions().deleteAssetsWithOutcome)
    remove.mockImplementationOnce(async (_, onDeleted) => {
      await pending
      onDeleted?.(new Set([folderAsset.id]))
      return 'success'
    })
    renderTab()
    const enter = () =>
      userEvent.click(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )
    await enter()
    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(remove).toHaveBeenCalledOnce()
    await userEvent.click(screen.getByRole('button', { name: 'Close details' }))
    await userEvent.click(
      screen.getByRole('button', { name: 'Back to all assets' }),
    )
    await enter()
    expect(resolveOutputAssetItems).toHaveBeenCalledTimes(2)
    finishDelete()
    await pending
    await nextTick()
    finishLoad(children)
    await waitFor(() => expect(shownAssetNames()).toEqual([siblingOutput.name]))
  })

  it('keeps only the failed output after a partial bulk deletion', async () => {
    localStorage.setItem('ff:assets', 'true')
    onTestFinished(() => localStorage.removeItem('ff:assets'))
    vi.mocked(resolveOutputAssetItems).mockResolvedValue([
      folderAsset,
      siblingOutput,
    ])
    vi.mocked(useAssetSelection).mockReturnValueOnce({
      ...useAssetSelection(),
      isSelected: vi.fn(() => true),
      getSelectedAssets: vi.fn((assets: AssetItem[]) => assets),
    })
    const remove = vi.mocked(useMediaAssetActions().deleteAssetsWithOutcome)
    remove.mockImplementationOnce(async (_, onDeleted) => {
      onDeleted?.(new Set([folderAsset.id]))
      return 'warning'
    })
    renderTab()
    const folder = screen.getByRole('button', { name: 'Enter output folder' })
    await userEvent.click(folder)
    await waitFor(() => expect(shownAssetNames()).toHaveLength(2))
    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.selection.deleteSelectedAll',
      }),
    )
    expect(remove).toHaveBeenCalledWith(
      [folderAsset, siblingOutput],
      expect.any(Function),
    )
    await waitFor(() =>
      expect(shownAssetNames()).toEqual(['multi-output-b.png']),
    )
  })

  it.for(['cancelled', 'error'] as const)(
    'keeps the open folder unchanged when the delete outcome is %s',
    async (outcome) => {
      await deleteFirstOutputInsideFolder({ outcome })
      await nextTick()

      expect(shownAssetNames()).toEqual([
        'multi-output.png',
        'multi-output-b.png',
      ])
    },
  )

  it('leaves the folder when the delete removed the whole job', async () => {
    await deleteFirstOutputInsideFolder({ assetsEnabled: false })

    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Back to all assets' }),
      ).not.toBeInTheDocument(),
    )
  })
})

it('gives the lightbox a playable URL for a video without a preview_url', async () => {
  useAssetsStore().outputAssets.items = [
    { ...folderAsset, id: 'clip', name: 'clip.mp4' },
  ]
  renderTab()

  await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

  expect(screen.getByTestId('lightbox-url').textContent).toBeTruthy()
})

it('opens a 3D asset through a URL that names its file when the assets API is on', async () => {
  distribution.isCloud = true
  useAssetsStore().outputAssets.items = [
    { ...folderAsset, id: 'mesh', name: 'mesh.glb' },
  ]
  renderTab()

  await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

  const { modelUrl } = useDialogStore().dialogStack.at(-1)?.contentProps ?? {}
  expect(
    new URL(String(modelUrl), location.href).searchParams.get('filename'),
  ).toBe('mesh.glb')
})

it.for([
  { isCloud: true, expected: 'true' },
  { isCloud: false, expected: 'false' },
])(
  'marks the lightbox item filename as a display name only on Cloud ($isCloud)',
  async ({ isCloud, expected }) => {
    distribution.isCloud = isCloud
    useAssetsStore().outputAssets.items = [
      { ...folderAsset, id: 'clip', name: 'clip.mp4' },
    ]
    renderTab()

    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

    expect(
      screen.getByTestId('lightbox-url').getAttribute('data-display-name'),
    ).toBe(expected)
  },
)

it('shows the sidebar close button when mounted as a sidebar tab', () => {
  renderTab({ realTemplate: true })

  expect(screen.getByRole('button', { name: 'Close sidebar' })).toBeVisible()
})

describe('AssetsSidebarTab context menu', () => {
  it('inspects an HDR output in the HDR viewer', async () => {
    useAssetsStore().outputAssets.items = [
      {
        ...folderAsset,
        name: 'sky.exr',
        loader_path: 'renders/sky.exr',
        preview_url: '/api/assets/sky-preview/content',
      },
    ]
    renderTab()

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.inspect',
      }),
    )

    expect(openHdrViewer).toHaveBeenCalledWith(
      expect.stringMatching(
        /\/view\?filename=sky\.exr&type=output&subfolder=renders$/,
      ),
    )
  })

  it('inserts a loadable image as a node', async () => {
    const asset = { ...folderAsset, name: 'image.png' }
    useAssetsStore().outputAssets.items = [asset]
    renderTab()

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.insertAsNodeInWorkflow',
      }),
    )

    expect(useMediaAssetActions().addWorkflow).toHaveBeenCalledWith(asset)
  })

  it('does not offer insertion for an unloadable file', async () => {
    useAssetsStore().outputAssets.items = [
      { ...folderAsset, name: 'result.txt' },
    ]
    renderTab()

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    await screen.findByRole('menu')

    expect(
      screen.queryByRole('menuitem', {
        name: 'mediaAsset.actions.insertAsNodeInWorkflow',
      }),
    ).not.toBeInTheDocument()
  })

  it('downloads grouped outputs through the multi-asset download action', async () => {
    renderTab()
    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )

    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.download',
      }),
    )

    expect(useMediaAssetActions().downloadAssets).toHaveBeenCalledWith([
      folderAsset,
    ])
  })

  it.for(['pointerDown', 'scroll'] as const)(
    'dismisses on outside %s',
    async (event) => {
      renderTab()
      await fireEvent.contextMenu(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )
      await screen.findByRole('menu')

      await fireEvent[event](
        screen.getByRole('heading', { name: 'Media Assets' }),
      )

      await waitFor(() =>
        expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
      )
    },
  )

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

  function mockBulkSelection(selected: AssetItem[]) {
    const base = useAssetSelection()
    vi.mocked(useAssetSelection).mockReturnValue({
      ...base,
      isSelected: vi.fn((id: string) => selected.some((a) => a.id === id)),
      getSelectedAssets: vi.fn(() => selected),
    })
  }

  it('places Delete last after a separator in the bulk selection menu when Delete is visible', async () => {
    const first = { ...folderAsset, id: 'out-1', name: 'first.png' }
    const second = { ...folderAsset, id: 'out-2', name: 'second.png' }
    useAssetsStore().outputAssets.items = [first, second]
    mockBulkSelection([first, second])
    renderTab()

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    const menu = await screen.findByRole('menu')

    expect(readMenuEntries(menu)).toEqual([
      'mediaAsset.selection.multipleSelectedAssets',
      'mediaAsset.selection.insertAllAssetsAsNodes',
      'mediaAsset.selection.openWorkflowAll',
      'mediaAsset.selection.exportWorkflowAll',
      'mediaAsset.selection.downloadSelectedAll',
      '---',
      'mediaAsset.selection.deleteSelectedAll',
    ])
  })

  it('omits the separator in the bulk selection menu when Delete is hidden', async () => {
    const first: AssetItem = {
      ...folderAsset,
      id: 'in-1',
      name: 'first.png',
      tags: ['input'],
    }
    const second: AssetItem = {
      ...folderAsset,
      id: 'in-2',
      name: 'second.png',
      tags: ['input'],
    }
    Object.assign(useAssetsStore(), {
      inputAssets: mockPagedList<AssetItem>({
        items: [first, second],
        loadMore: vi.fn(async () => false),
      }),
    })
    mockBulkSelection([first, second])
    renderTab()

    await userEvent.click(screen.getByRole('tab', { name: 'Imported' }))
    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    const menu = await screen.findByRole('menu')

    expect(readMenuEntries(menu)).toEqual([
      'mediaAsset.selection.multipleSelectedAssets',
      'mediaAsset.selection.insertAllAssetsAsNodes',
      'mediaAsset.selection.openWorkflowAll',
      'mediaAsset.selection.exportWorkflowAll',
      'mediaAsset.selection.downloadSelectedAll',
    ])
  })
})

describe('AssetsSidebarTab tab panel', () => {
  it('labels the asset list with the selected tab', async () => {
    renderTab()

    expect(
      screen.getByRole('tabpanel', { name: 'Generated' }),
    ).toContainElement(screen.getByTestId('assets-grid'))

    await userEvent.click(screen.getByRole('tab', { name: 'Imported' }))

    expect(screen.getByRole('tabpanel', { name: 'Imported' })).toBeVisible()
  })

  it('keeps the panel in the tab order', () => {
    renderTab()

    expect(screen.getByRole('tabpanel', { name: 'Generated' })).toHaveAttribute(
      'tabindex',
      '0',
    )
  })
})

describe('AssetsSidebarTab deleting a job whose files are partly loaded', () => {
  function jobCard(id: string, files: string[]): AssetItem {
    return {
      ...folderAsset,
      id,
      name: files[0],
      user_metadata: {
        jobId: id,
        subfolder: '',
        assetId: files[0],
        outputCount: files.length,
        allOutputs: files.map((filename) => ({ assetId: filename, filename })),
      },
    }
  }

  const otherJob = jobCard('other-job', ['other.png'])
  const partOfJob = jobCard('split-job', ['b.png'])
  const wholeJob = jobCard('split-job', ['a.png', 'b.png'])

  function listPages(loaded: AssetItem[], ...pages: (AssetItem[] | 'fails')[]) {
    enableFlags('assets', 'asset_management')
    const { outputAssets } = useAssetsStore()
    Object.assign(outputAssets, { hasMore: true, items: loaded })
    vi.mocked(outputAssets.loadMore).mockImplementation(async () => {
      const page = pages.shift()
      if (!page || page === 'fails') return false
      Object.assign(outputAssets, { hasMore: pages.length > 0, items: page })
      return true
    })
    return outputAssets
  }

  async function deleteFromMenu(name: string) {
    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name }))
  }

  const deleteCard = () => deleteFromMenu('mediaAsset.actions.delete')

  it('deletes every file of the job from its card', async () => {
    listPages([partOfJob], [wholeJob, otherJob])
    renderTab()

    await deleteCard()

    await waitFor(() =>
      expect(
        useMediaAssetActions().deleteAssetsWithOutcome,
      ).toHaveBeenCalledExactlyOnceWith([wholeJob], expect.any(Function)),
    )
  })

  it('keeps loading while the job reaches the end of each page', async () => {
    const longerJob = jobCard('split-job', ['0.png', 'a.png', 'b.png'])
    listPages([partOfJob], [wholeJob], [longerJob, otherJob])
    renderTab()

    await deleteCard()

    await waitFor(() =>
      expect(
        useMediaAssetActions().deleteAssetsWithOutcome,
      ).toHaveBeenCalledExactlyOnceWith([longerJob], expect.any(Function)),
    )
  })

  it('deletes every file of the job from a selection', async () => {
    listPages([otherJob, partOfJob], [otherJob, wholeJob])
    vi.mocked(useAssetSelection).mockReturnValueOnce({
      ...useAssetSelection(),
      isSelected: vi.fn(() => true),
      getSelectedAssets: vi.fn((assets: AssetItem[]) => assets),
    })
    renderTab()

    await deleteFromMenu('mediaAsset.selection.deleteSelectedAll')

    await waitFor(() =>
      expect(
        useMediaAssetActions().deleteAssetsWithOutcome,
      ).toHaveBeenCalledExactlyOnceWith(
        [otherJob, wholeJob],
        expect.any(Function),
      ),
    )
  })

  it('deletes every file of the job from the details modal', async () => {
    const { loadMore } = listPages([partOfJob], 'fails', [wholeJob, otherJob])
    renderTab()
    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))
    await waitFor(() => expect(loadMore).toHaveBeenCalledOnce())

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() =>
      expect(
        useMediaAssetActions().deleteAssetsWithOutcome,
      ).toHaveBeenCalledExactlyOnceWith(wholeJob, expect.any(Function)),
    )
  })

  it('deletes nothing when the rest of the job cannot be loaded', async () => {
    listPages([partOfJob], 'fails')
    renderTab()

    await deleteCard()

    await waitFor(() =>
      expect(useToast().error).toHaveBeenCalledWith(
        'mediaAsset.assetDelete.error',
      ),
    )
    expect(
      useMediaAssetActions().deleteAssetsWithOutcome,
    ).not.toHaveBeenCalled()
  })

  it('deletes nothing from a selection when the rest of a job cannot be loaded', async () => {
    listPages([otherJob, partOfJob], 'fails')
    vi.mocked(useAssetSelection).mockReturnValueOnce({
      ...useAssetSelection(),
      isSelected: vi.fn(() => true),
      getSelectedAssets: vi.fn((assets: AssetItem[]) => assets),
    })
    renderTab()

    await deleteFromMenu('mediaAsset.selection.deleteSelectedAll')

    await waitFor(() =>
      expect(useToast().error).toHaveBeenCalledWith(
        'mediaAsset.assetDelete.error',
      ),
    )
    expect(
      useMediaAssetActions().deleteAssetsWithOutcome,
    ).not.toHaveBeenCalled()
  })

  it('deletes nothing from the details modal when the rest of the job cannot be loaded', async () => {
    const { loadMore } = listPages([partOfJob], 'fails', 'fails')
    renderTab()
    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))
    await waitFor(() => expect(loadMore).toHaveBeenCalledOnce())

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() =>
      expect(useToast().error).toHaveBeenCalledWith(
        'mediaAsset.assetDelete.error',
      ),
    )
    expect(
      useMediaAssetActions().deleteAssetsWithOutcome,
    ).not.toHaveBeenCalled()
  })

  it('asks once when delete is clicked again while the job is loading', async () => {
    const outputAssets = listPages([partOfJob])
    let finishPage = () => {}
    const pageLoaded = new Promise<boolean>((resolve) => {
      finishPage = () => resolve(true)
    })
    vi.mocked(outputAssets.loadMore).mockReturnValue(pageLoaded)
    renderTab()

    await deleteCard()
    await deleteCard()
    Object.assign(outputAssets, { hasMore: false, items: [wholeJob] })
    finishPage()

    await waitFor(() =>
      expect(
        useMediaAssetActions().deleteAssetsWithOutcome,
      ).toHaveBeenCalledExactlyOnceWith([wholeJob], expect.any(Function)),
    )
  })

  it('deletes an imported file while a job page never finishes loading', async () => {
    distribution.isCloud = true
    enableFlags('asset_deletion_enabled')
    const outputAssets = listPages([partOfJob])
    vi.mocked(outputAssets.loadMore).mockReturnValue(new Promise(() => {}))
    const importedFile = { ...folderAsset, id: 'imported', tags: ['input'] }
    Object.assign(useAssetsStore(), {
      inputAssets: mockPagedList<AssetItem>({ items: [importedFile] }),
    })
    renderTab()

    await deleteCard()
    await waitFor(() => expect(outputAssets.loadMore).toHaveBeenCalled())
    await userEvent.click(screen.getByRole('tab', { name: 'Imported' }))
    await deleteCard()

    await waitFor(() =>
      expect(
        useMediaAssetActions().deleteAssetsWithOutcome,
      ).toHaveBeenCalledExactlyOnceWith([importedFile], expect.any(Function)),
    )
  })

  it.for([
    { result: 'loads', pageLoads: true, items: [wholeJob] },
    { result: 'fails', pageLoads: false, items: [partOfJob] },
  ])(
    'stays silent when the page $result after the tab closed',
    async ({ pageLoads, items }) => {
      const outputAssets = listPages([partOfJob])
      let finishPage = () => {}
      vi.mocked(outputAssets.loadMore).mockImplementation(
        () =>
          new Promise((resolve) => {
            finishPage = () => resolve(pageLoads)
          }),
      )
      const { unmount } = renderTab()

      await deleteCard()
      unmount()
      Object.assign(outputAssets, { hasMore: !pageLoads, items })
      finishPage()
      await new Promise((resolve) => setTimeout(resolve))

      expect(
        useMediaAssetActions().deleteAssetsWithOutcome,
      ).not.toHaveBeenCalled()
      expect(useToast().error).not.toHaveBeenCalled()
    },
  )

  it('loads no further page for a job followed by another one', async () => {
    const { loadMore } = listPages([wholeJob, otherJob])
    renderTab()

    await deleteCard()

    await waitFor(() =>
      expect(
        useMediaAssetActions().deleteAssetsWithOutcome,
      ).toHaveBeenCalledExactlyOnceWith([wholeJob], expect.any(Function)),
    )
    expect(loadMore).not.toHaveBeenCalled()
  })
})

describe('AssetsSidebarTab asset details modal', () => {
  async function openFirstAsset(name: string) {
    useAssetsStore().outputAssets.items = [{ ...folderAsset, id: name, name }]
    renderTab()
    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))
  }

  it('opens an image in the details modal when asset management is on', async () => {
    enableFlags('assets', 'asset_management')

    await openFirstAsset('photo.png')

    expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
      'photo.png',
    )
    expect(screen.getByTestId('lightbox-url')).toBeEmptyDOMElement()
  })

  it('asks the server for the selected order and pages through it from the modal', async () => {
    enableFlags('assets', 'asset_management')
    const oldest = { ...folderAsset, id: 'oldest', name: 'oldest.png' }
    const fetchApi = vi.spyOn(api, 'fetchApi')
    fetchApi.mockImplementation(async (url) => {
      const { searchParams } = new URL(url, 'http://localhost')
      const isOldestFirst = searchParams.get('order') === 'asc'
      const isFirstPage = !searchParams.has('after')
      return new Response(
        JSON.stringify({
          assets: isOldestFirst && isFirstPage ? [oldest] : [],
          total: 2,
          has_more: isOldestFirst && isFirstPage,
          ...(isOldestFirst && isFirstPage && { next_cursor: 'page-2' }),
        }),
      )
    })
    renderTab({ sortable: true })

    await userEvent.click(screen.getByRole('button', { name: 'Oldest first' }))
    await vi.waitFor(() =>
      expect(screen.getByRole('button', { name: 'Zoom' })).toBeVisible(),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

    expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
      'oldest.png',
    )
    await vi.waitFor(() =>
      expect(
        fetchApi.mock.calls
          .map(([url]) => new URL(url, 'http://localhost'))
          .filter(({ searchParams }) => searchParams.get('after') === 'page-2')
          .map(({ searchParams }) => [
            searchParams.get('sort'),
            searchParams.get('order'),
          ]),
      ).toEqual([['created_at', 'asc']]),
    )
  })

  it.for([
    { job_id: '11111111-1111-4111-8111-111111111111', copyJobIdItems: 1 },
    { job_id: undefined, copyJobIdItems: 0 },
  ])(
    'offers Delete for a preview listed as its own card, and Copy job ID when it has a job ($job_id)',
    async ({ job_id, copyJobIdItems }) => {
      enableFlags('assets', 'asset_management')
      const preview = {
        ...folderAsset,
        tags: ['temp'],
        name: 'preview.png',
        job_id,
        user_metadata: undefined,
      }
      vi.spyOn(api, 'fetchApi').mockImplementation(async () =>
        Response.json({ assets: [preview], total: 1, has_more: false }),
      )
      renderTab({ sortable: true })
      await userEvent.click(
        screen.getByRole('button', { name: 'Oldest first' }),
      )
      expect(await screen.findByText('preview.png')).toBeVisible()

      await fireEvent.contextMenu(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )

      expect(
        await screen.findByRole('menuitem', {
          name: 'mediaAsset.actions.delete',
        }),
      ).toBeVisible()
      expect(
        screen.queryAllByRole('menuitem', {
          name: 'mediaAsset.actions.copyJobId',
        }),
      ).toHaveLength(copyJobIdItems)
    },
  )

  it('loads the other tab once, in the selected order', async () => {
    enableFlags('assets', 'asset_management')
    const fetchApi = vi
      .spyOn(api, 'fetchApi')
      .mockImplementation(async () =>
        Response.json({ assets: [], total: 0, has_more: false }),
      )
    renderTab({ sortable: true, realTemplate: true })
    await userEvent.click(screen.getByRole('button', { name: 'Oldest first' }))
    fetchApi.mockClear()

    await userEvent.click(screen.getByRole('tab', { name: 'Imported' }))

    await vi.waitFor(() => expect(fetchApi).toHaveBeenCalled())
    const requests = fetchApi.mock.calls.map(
      ([url]) => new URL(url, 'http://localhost').searchParams,
    )
    expect(
      requests.map((params) => [params.get('tags_any'), params.get('order')]),
    ).toEqual([['input', 'asc']])
  })

  describe('searching', () => {
    const searchBox = () => screen.getByRole('textbox', { name: 'Search' })

    function mockServer() {
      const fetchApi = vi
        .spyOn(api, 'fetchApi')
        .mockImplementation(async () =>
          Response.json({ assets: [], total: 0, has_more: false }),
        )
      const requests = () =>
        fetchApi.mock.calls.map(([url]) => {
          const { searchParams } = new URL(url, 'http://localhost')
          return [
            searchParams.get('tags_any'),
            searchParams.get('name_contains'),
          ]
        })
      return { fetchApi, requests }
    }

    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      onTestFinished(() => {
        vi.useRealTimers()
      })
    })

    it('sends one trimmed request once typing pauses, and lists the store again as soon as the search is cleared', async () => {
      enableFlags('assets', 'asset_management')
      const { requests } = mockServer()
      renderTab({ searchable: true })
      expect(screen.getByText('multi-output.png')).toBeVisible()

      await fireEvent.update(searchBox(), 'c')
      await vi.advanceTimersByTimeAsync(200)
      await fireEvent.update(searchBox(), ' cat ')
      await vi.advanceTimersByTimeAsync(200)
      expect(requests()).toEqual([])

      await vi.advanceTimersByTimeAsync(150)
      expect(requests()).toEqual([['output,temp', 'cat']])
      expect(screen.queryByText('multi-output.png')).not.toBeInTheDocument()

      await fireEvent.update(searchBox(), '')
      expect(screen.getByText('multi-output.png')).toBeVisible()
    })

    it('drops the selection when a search starts and when it is cleared', async () => {
      enableFlags('assets', 'asset_management')
      mockServer()
      renderTab({ searchable: true })
      const { clearSelection } = vi
        .mocked(useAssetSelection)
        .mock.results.at(-1)!.value
      vi.mocked(clearSelection).mockClear()

      await fireEvent.update(searchBox(), 'cat')
      await vi.advanceTimersByTimeAsync(400)
      expect(clearSelection).toHaveBeenCalledTimes(1)

      await fireEvent.update(searchBox(), '')
      expect(clearSelection).toHaveBeenCalledTimes(2)
    })

    it('closes an open context menu when the search changes', async () => {
      enableFlags('assets', 'asset_management')
      const job_id = '11111111-1111-4111-8111-111111111111'
      useAssetsStore().outputAssets.items = [{ ...folderAsset, id: job_id }]
      mockServer().fetchApi.mockImplementation(async () =>
        Response.json({
          assets: [{ ...folderAsset, name: 'found.png', job_id }],
          total: 1,
          has_more: false,
        }),
      )
      renderTab({ searchable: true })
      await fireEvent.update(searchBox(), 'multi')
      await fireEvent.contextMenu(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )
      expect(await screen.findByRole('menu')).toBeVisible()

      await vi.advanceTimersByTimeAsync(400)

      expect(await screen.findByText('found.png')).toBeVisible()
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    })

    it('sends nothing when a folder is opened before typing pauses', async () => {
      enableFlags('assets', 'asset_management')
      const { requests } = mockServer()
      vi.mocked(resolveOutputAssetItems).mockResolvedValue([folderAsset])
      renderTab({ searchable: true })

      await fireEvent.update(searchBox(), 'multi')
      await userEvent.click(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )
      await vi.advanceTimersByTimeAsync(400)

      expect(requests()).toEqual([])
    })

    it('sends nothing for a blank search', async () => {
      enableFlags('assets', 'asset_management')
      const { requests } = mockServer()
      renderTab({ searchable: true })

      await fireEvent.update(searchBox(), '   ')
      await vi.advanceTimersByTimeAsync(400)

      expect(requests()).toEqual([])
    })

    it.for([
      { state: 'applied', typedFor: 400 },
      { state: 'still waiting for typing to pause', typedFor: 100 },
    ])(
      'opens the other tab without a search that is $state',
      async ({ typedFor }) => {
        enableFlags('assets', 'asset_management')
        const { fetchApi, requests } = mockServer()
        const { inputAssets } = useAssetsStore()
        const reload = vi
          .spyOn(inputAssets, 'invalidate')
          .mockResolvedValue(undefined)
        renderTab({ searchable: true, realTemplate: true })
        await fireEvent.update(searchBox(), 'cat')
        await vi.advanceTimersByTimeAsync(typedFor)
        fetchApi.mockClear()

        await userEvent.click(screen.getByRole('tab', { name: 'Imported' }))
        await vi.advanceTimersByTimeAsync(400)

        expect(searchBox()).toHaveValue('')
        expect(requests().map(([, search]) => search)).not.toContain('cat')
        expect(reload).toHaveBeenCalledOnce()
      },
    )

    it('searches an open folder in the browser and drops the search when leaving it', async () => {
      enableFlags('assets', 'asset_management')
      const { fetchApi, requests } = mockServer()
      fetchApi.mockImplementation(async () =>
        Response.json({ assets: [folderAsset], total: 1, has_more: false }),
      )
      vi.mocked(resolveOutputAssetItems).mockResolvedValue([
        { ...folderAsset, id: 'cat', name: 'cat.png' },
        { ...folderAsset, id: 'dog', name: 'dog.png' },
      ])
      renderTab({ searchable: true })
      await fireEvent.update(searchBox(), 'multi')
      await vi.advanceTimersByTimeAsync(400)
      expect(requests()).toEqual([['output,temp', 'multi']])

      await userEvent.click(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )
      await fireEvent.update(searchBox(), 'dog')
      await vi.advanceTimersByTimeAsync(400)
      expect(screen.getByText('dog.png')).toBeVisible()
      expect(screen.queryByText('cat.png')).not.toBeInTheDocument()
      expect(requests()).toHaveLength(1)

      await fireEvent.update(searchBox(), '')
      await userEvent.click(
        screen.getByRole('button', { name: 'Back to all assets' }),
      )
      await vi.advanceTimersByTimeAsync(400)
      expect(requests()).toHaveLength(1)
      expect(screen.getByText('multi-output.png')).toBeVisible()
    })

    it.for([['assets'], ['asset_management']])(
      'searches the loaded assets in the browser with only %s on',
      async ([flag]) => {
        enableFlags(flag)
        const { requests } = mockServer()
        useAssetsStore().outputAssets.items = [
          folderAsset,
          { ...folderAsset, id: 'forest', name: 'forest.png' },
        ]
        renderTab({ searchable: true })

        await fireEvent.update(searchBox(), 'forrest')
        await vi.advanceTimersByTimeAsync(400)

        expect(screen.getByText('forest.png')).toBeVisible()
        expect(screen.queryByText('multi-output.png')).not.toBeInTheDocument()
        expect(requests().map(([, search]) => search)).not.toContain('forrest')
      },
    )
  })

  describe('filtering', () => {
    function mockServer(assets: unknown[] = []) {
      const fetchApi = vi
        .spyOn(api, 'fetchApi')
        .mockImplementation(async () =>
          Response.json({ assets, total: assets.length, has_more: false }),
        )
      const requests = () =>
        fetchApi.mock.calls.map(([url]) => {
          const { searchParams } = new URL(url, 'http://localhost')
          return [searchParams.get('tags_any'), searchParams.get('media_type')]
        })
      return { fetchApi, requests }
    }

    it.for([
      { isCloud: false, flags: ['assets', 'asset_management'], menus: 1 },
      { isCloud: false, flags: ['assets'], menus: 0 },
      { isCloud: false, flags: ['asset_management'], menus: 0 },
      { isCloud: true, flags: ['assets'], menus: 1 },
    ])(
      'shows $menus filter menus with $flags on, where Cloud is $isCloud',
      ({ isCloud, flags, menus }) => {
        distribution.isCloud = isCloud
        enableFlags(...flags)
        mockServer()

        renderTab({ searchable: true })

        expect(
          screen.queryAllByRole('button', { name: 'Filter by' }),
        ).toHaveLength(menus)
      },
    )

    it('lists what the server finds, and the store again once the filter is cleared', async () => {
      enableFlags('assets', 'asset_management')
      const { requests } = mockServer([
        { ...folderAsset, id: 'unlisted', name: 'film.unknown' },
      ])
      const filters = useMediaAssetFilterStore()
      renderTab({ searchable: true })
      expect(screen.getByText('multi-output.png')).toBeVisible()
      expect(requests()).toEqual([])

      filters.mediaTypeFilters = ['video']
      expect(await screen.findByText('film.unknown')).toBeVisible()
      expect(screen.queryByText('multi-output.png')).not.toBeInTheDocument()
      expect(requests()).toEqual([['output,temp', 'video']])

      filters.mediaTypeFilters = []
      expect(await screen.findByText('multi-output.png')).toBeVisible()
      expect(requests()).toHaveLength(1)
    })

    it('drops the selection when a filter is set and when it is cleared', async () => {
      enableFlags('assets', 'asset_management')
      mockServer()
      const filters = useMediaAssetFilterStore()
      renderTab()
      const { clearSelection } = vi
        .mocked(useAssetSelection)
        .mock.results.at(-1)!.value
      vi.mocked(clearSelection).mockClear()

      filters.dateFilter = 'week'
      await nextTick()
      expect(clearSelection).toHaveBeenCalledTimes(1)

      filters.dateFilter = ''
      await nextTick()
      expect(clearSelection).toHaveBeenCalledTimes(2)
    })

    it('keeps the filter on the other tab and loads it once', async () => {
      enableFlags('assets', 'asset_management')
      const { fetchApi, requests } = mockServer()
      useMediaAssetFilterStore().mediaTypeFilters = ['video']
      renderTab({ realTemplate: true })
      await vi.waitFor(() => expect(fetchApi).toHaveBeenCalled())
      fetchApi.mockClear()

      await userEvent.click(screen.getByRole('tab', { name: 'Imported' }))

      await vi.waitFor(() => expect(fetchApi).toHaveBeenCalled())
      await vi.advanceTimersByTimeAsync(400)
      expect(requests()).toEqual([['input', 'video']])
    })

    it('does not filter an open folder again, and leaves it when a filter changes', async () => {
      enableFlags('assets', 'asset_management')
      const { requests } = mockServer([folderAsset])
      const filters = useMediaAssetFilterStore()
      filters.mediaTypeFilters = ['image']
      vi.mocked(resolveOutputAssetItems).mockResolvedValue([
        { ...folderAsset, id: 'photo', name: 'photo.png' },
        { ...folderAsset, id: 'scan', name: 'scan.unknown' },
      ])
      renderTab()
      expect(await screen.findByText('multi-output.png')).toBeVisible()
      await userEvent.click(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )
      expect(await screen.findByText('scan.unknown')).toBeVisible()
      expect(screen.getByText('photo.png')).toBeVisible()

      filters.mediaTypeFilters = []

      await waitFor(() =>
        expect(screen.queryByText('scan.unknown')).not.toBeInTheDocument(),
      )
      expect(
        screen.queryByRole('button', { name: 'Back to all assets' }),
      ).not.toBeInTheDocument()
      expect(screen.getByText('multi-output.png')).toBeVisible()
      expect(requests()).toEqual([['output,temp', 'image']])
    })

    it('asks once for the text in the search box when a filter change leaves an open folder', async () => {
      enableFlags('assets', 'asset_management')
      const { fetchApi } = mockServer([folderAsset])
      vi.mocked(resolveOutputAssetItems).mockResolvedValue([folderAsset])
      renderTab({ searchable: true })
      const searchBox = screen.getByRole('textbox', { name: 'Search' })
      await fireEvent.update(searchBox, 'multi')
      await vi.waitFor(() => expect(fetchApi).toHaveBeenCalledOnce())
      await screen.findByText('multi-output.png')
      await userEvent.click(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )
      await fireEvent.update(searchBox, 'output')

      useMediaAssetFilterStore().mediaTypeFilters = ['image']
      await vi.advanceTimersByTimeAsync(400)

      expect(fetchApi).toHaveBeenCalledTimes(2)
      const [url] = fetchApi.mock.calls[1]
      const { searchParams } = new URL(url, 'http://localhost')
      expect(searchParams.get('name_contains')).toBe('output')
      expect(searchParams.get('media_type')).toBe('image')
      expect(searchBox).toHaveValue('output')
    })

    it('reports an open folder that fails to load, and leaves it', async () => {
      enableFlags('assets', 'asset_management')
      mockServer([folderAsset])
      vi.stubGlobal('reportError', vi.fn())
      vi.mocked(resolveOutputAssetItems).mockRejectedValue(new Error('offline'))
      const showError = vi.spyOn(useToast(), 'error')
      renderTab()

      await userEvent.click(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )

      await vi.waitFor(() => expect(showError).toHaveBeenCalledOnce())
      expect(
        screen.queryByRole('button', { name: 'Back to all assets' }),
      ).not.toBeInTheDocument()
    })

    it('stays quiet about a folder that fails to load after a filter change closed it', async () => {
      enableFlags('assets', 'asset_management')
      mockServer([folderAsset])
      vi.stubGlobal('reportError', vi.fn())
      let fail: (error: Error) => void = () => {}
      vi.mocked(resolveOutputAssetItems).mockReturnValue(
        new Promise((_, reject) => (fail = reject)),
      )
      const showError = vi.spyOn(useToast(), 'error')
      renderTab()
      await userEvent.click(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )

      useMediaAssetFilterStore().dateFilter = 'week'
      await nextTick()
      fail(new Error('offline'))
      await vi.advanceTimersByTimeAsync(0)

      expect(showError).not.toHaveBeenCalled()
    })

    it('reloads nothing when a folder is left with the same filter', async () => {
      enableFlags('assets', 'asset_management')
      const { requests } = mockServer([folderAsset])
      useMediaAssetFilterStore().mediaTypeFilters = ['image']
      vi.mocked(resolveOutputAssetItems).mockResolvedValue([folderAsset])
      renderTab()
      await screen.findByText('multi-output.png')

      await userEvent.click(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )
      await userEvent.click(
        screen.getByRole('button', { name: 'Back to all assets' }),
      )

      expect(screen.getByText('multi-output.png')).toBeVisible()
      expect(requests()).toEqual([['output,temp', 'image']])
    })

    it.for([['assets'], ['asset_management']])(
      'filters the loaded assets in the browser with only %s on',
      async ([flag]) => {
        enableFlags(flag)
        const { requests } = mockServer()
        useAssetsStore().outputAssets.items = [
          folderAsset,
          { ...folderAsset, id: 'film', name: 'film.mp4' },
        ]
        renderTab()

        useMediaAssetFilterStore().mediaTypeFilters = ['video']
        await waitFor(() =>
          expect(
            screen.queryByText('multi-output.png'),
          ).not.toBeInTheDocument(),
        )

        expect(screen.getByText('film.mp4')).toBeVisible()
        expect(requests().map(([, mediaType]) => mediaType)).not.toContain(
          'video',
        )
      },
    )
  })

  it('loads no further page from the modal when the browser sorts the loaded assets', async () => {
    enableFlags('asset_management')
    const { outputAssets } = useAssetsStore()
    outputAssets.hasMore = true
    outputAssets.items = [
      { ...folderAsset, id: 'photo.png', name: 'photo.png' },
    ]
    renderTab({ sortable: true })
    await userEvent.click(screen.getByRole('button', { name: 'Oldest first' }))

    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

    expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
      'photo.png',
    )
    expect(outputAssets.loadMore).not.toHaveBeenCalled()
  })

  it('loads no further page from the modal for an asset in a folder', async () => {
    enableFlags('assets', 'asset_management')
    const { outputAssets } = useAssetsStore()
    outputAssets.hasMore = true
    vi.mocked(resolveOutputAssetItems).mockResolvedValue([
      { ...folderAsset, id: 'photo.png', name: 'photo.png' },
    ])
    renderTab()
    await userEvent.click(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

    expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
      'photo.png',
    )
    expect(outputAssets.loadMore).not.toHaveBeenCalled()
  })

  it('shows a further page loading in the modal, then tries a failed page again on request', async () => {
    enableFlags('assets', 'asset_management')
    const { outputAssets } = useAssetsStore()
    outputAssets.hasMore = true
    let fail: (loaded: false) => void = () => {}
    vi.mocked(outputAssets.loadMore).mockReturnValueOnce(
      new Promise((resolve) => (fail = resolve)),
    )
    outputAssets.items = [
      { ...folderAsset, id: 'photo.png', name: 'photo.png' },
    ]
    renderTab({ realModal: true })

    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))
    expect(
      await screen.findByRole('status', { name: 'assetDetails.loadingMore' }),
    ).toBeVisible()

    fail(false)
    await userEvent.click(
      await screen.findByRole('button', { name: 'assetDetails.loadMoreRetry' }),
    )

    expect(outputAssets.loadMore).toHaveBeenCalledTimes(2)
  })

  it('loads no further page while the modal is closed', () => {
    enableFlags('assets', 'asset_management')
    const { outputAssets } = useAssetsStore()
    outputAssets.hasMore = true
    outputAssets.items = [
      { ...folderAsset, id: 'photo.png', name: 'photo.png' },
    ]

    renderTab()

    expect(outputAssets.loadMore).not.toHaveBeenCalled()
  })

  describe('after deleting the open asset', () => {
    async function deleteOpenAsset(dropsFromList: boolean) {
      enableFlags('assets', 'asset_management')
      const { outputAssets } = useAssetsStore()
      const invalidate = vi.spyOn(outputAssets, 'invalidate')
      vi.mocked(
        useMediaAssetActions().deleteAssetsWithOutcome,
      ).mockImplementation(async () => {
        if (dropsFromList) outputAssets.items = []
        return 'success'
      })
      await openFirstAsset('photo.png')
      invalidate.mockClear()

      await userEvent.click(screen.getByRole('button', { name: 'Delete' }))

      return invalidate
    }

    it('keeps the loaded pages when the list already dropped the asset', async () => {
      const invalidate = await deleteOpenAsset(true)

      await waitFor(() => expect(invalidate).toHaveBeenCalled())
      await new Promise((resolve) => setTimeout(resolve))
      expect(invalidate).not.toHaveBeenCalledWith()
    })

    it('reloads the list when the asset is still in it', async () => {
      const invalidate = await deleteOpenAsset(false)

      await waitFor(() => expect(invalidate).toHaveBeenCalledWith())
    })
  })

  describe('deleting the open asset in a folder', () => {
    async function deleteFirstOfTwo(outcome: 'success' | 'warning' | 'error') {
      enableFlags('assets', 'asset_management')
      vi.mocked(resolveOutputAssetItems).mockResolvedValue([
        { ...folderAsset, id: 'a', name: 'a.png' },
        { ...folderAsset, id: 'b', name: 'b.png' },
      ])
      vi.mocked(
        useMediaAssetActions().deleteAssetsWithOutcome,
      ).mockImplementation(async (_, onDeleted) => {
        if (outcome === 'success') onDeleted?.(new Set(['a']))
        return outcome
      })
      renderTab()
      await userEvent.click(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )
      await userEvent.click(screen.getAllByRole('button', { name: 'Zoom' })[0])

      await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    }

    it('moves to the next asset once the delete succeeded', async () => {
      await deleteFirstOfTwo('success')

      await waitFor(() =>
        expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
          'b.png',
        ),
      )
    })

    it.for(['warning', 'error'] as const)(
      'stays on the asset when the delete ends as %s',
      async (outcome) => {
        await deleteFirstOfTwo(outcome)

        expect(
          useMediaAssetActions().deleteAssetsWithOutcome,
        ).toHaveBeenCalledOnce()
        expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
          'a.png',
        )
      },
    )
  })

  it('reloads the list after a delete that removed only part of the asset', async () => {
    enableFlags('assets', 'asset_management')
    const invalidate = vi.spyOn(useAssetsStore().outputAssets, 'invalidate')
    vi.mocked(useMediaAssetActions().deleteAssetsWithOutcome).mockResolvedValue(
      'warning',
    )
    await openFirstAsset('photo.png')
    invalidate.mockClear()

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith())
    expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
      'photo.png',
    )
  })

  it('ignores a second delete while the first is pending', async () => {
    enableFlags('assets', 'asset_management')
    let finish: (outcome: 'cancelled') => void = () => {}
    const deleteAssets = vi
      .mocked(useMediaAssetActions().deleteAssetsWithOutcome)
      .mockReturnValue(new Promise((resolve) => (finish = resolve)))
    await openFirstAsset('photo.png')
    deleteAssets.mockClear()

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    finish('cancelled')

    expect(deleteAssets).toHaveBeenCalledOnce()
  })

  it('keeps the lightbox when asset management and lineage are off', async () => {
    distribution.isCloud = true
    enableFlags('assets')

    await openFirstAsset('photo.png')

    expect(screen.getByTestId('details-modal-asset')).toBeEmptyDOMElement()
    expect(screen.getByTestId('lightbox-url').textContent).toBeTruthy()
  })

  describe('with only lineage on', () => {
    beforeEach(() => {
      distribution.isCloud = true
      enableFlags('assets', 'lineage_panel_enabled')
    })

    it.for([
      'photo.png',
      'clip.mp4',
      'voice.flac',
      'notes.txt',
      'robot.glb',
      'sky.exr',
    ])('opens %s in the details modal', async (name) => {
      await openFirstAsset(name)

      expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(name)
      expect(screen.getByTestId('lightbox-url')).toBeEmptyDOMElement()
      expect(openHdrViewer).not.toHaveBeenCalled()
    })

    it('opens nothing for a file no viewer shows', async () => {
      await openFirstAsset('archive.zip')

      expect(screen.getByTestId('details-modal-asset')).toBeEmptyDOMElement()
      expect(screen.getByTestId('lightbox-url')).toBeEmptyDOMElement()
    })

    it('loads the next page of the list from the modal', async () => {
      const { outputAssets } = useAssetsStore()
      outputAssets.hasMore = true

      await openFirstAsset('photo.png')

      await vi.waitFor(() => expect(outputAssets.loadMore).toHaveBeenCalled())
    })
  })

  it('opens an HDR image in the details modal, and its viewer from Controls', async () => {
    enableFlags('assets', 'asset_management')

    await openFirstAsset('sky.exr')

    expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
      'sky.exr',
    )
    expect(openHdrViewer).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Controls' }))

    expect(openHdrViewer).toHaveBeenCalled()
  })

  it('keeps the open asset while the list reloads and closes it when the reload comes back empty', async () => {
    enableFlags('assets', 'asset_management')
    const { outputAssets } = useAssetsStore()
    await openFirstAsset('photo.png')

    outputAssets.isLoading = true
    outputAssets.items = []

    await nextTick()
    expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
      'photo.png',
    )

    outputAssets.isLoading = false

    await waitFor(() =>
      expect(screen.getByTestId('details-modal-asset')).toBeEmptyDOMElement(),
    )
  })

  it('keeps the HDR viewer for an HDR image when asset management is off', async () => {
    enableFlags('assets')

    await openFirstAsset('sky.exr')

    expect(screen.getByTestId('details-modal-asset')).toBeEmptyDOMElement()
    expect(openHdrViewer).toHaveBeenCalled()
  })
})

describe('AssetsSidebarTab project assets', () => {
  beforeEach(() => {
    distribution.isCloud = true
  })

  async function selectNonDefaultProject() {
    vi.mocked(projectsApi.list).mockResolvedValue(listProjectsByRole.owner)
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    return projectsStore
  }

  async function selectDefaultProject() {
    vi.mocked(projectsApi.list).mockResolvedValue(listProjectsByRole.owner)
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-default')
    return projectsStore
  }

  it('shows the visibility notice without a dismiss button for a non-default project', async () => {
    await selectNonDefaultProject()
    renderTab()

    const notice = screen.getByRole('note')
    expect(notice).toHaveTextContent(
      'Everyone with access to this project can see media uploaded or generated here.',
    )
    expect(within(notice).queryByRole('button')).not.toBeInTheDocument()
  })

  it('hides the visibility notice for the default project', async () => {
    await selectDefaultProject()
    renderTab()

    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  it('keeps notice hidden and asset open unchanged when projects are unavailable', async () => {
    const fetchSpy = vi.spyOn(api, 'fetchApi')
    useAssetsStore().outputAssets.items = [
      { ...folderAsset, id: 'clip', name: 'clip.mp4' },
    ]
    renderTab()

    expect(screen.queryByRole('note')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(screen.getByTestId('lightbox-url').textContent).toBeTruthy()
    expect(
      useDialogStore().dialogStack.some(
        ({ key }) => key === PROJECT_ITEM_NOT_FOUND_DIALOG_KEY,
      ),
    ).toBe(false)
  })

  it('shows the item not found dialog when opening an asset returns 404 in a non-default project', async () => {
    await selectNonDefaultProject()
    const toastError = vi.spyOn(useToast(), 'error')
    const fetchSpy = vi
      .spyOn(api, 'fetchApi')
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
    useAssetsStore().outputAssets.items = [
      {
        ...folderAsset,
        id: 'missing-asset',
        name: 'missing.png',
        user_metadata: { assetId: 'missing-asset' },
      },
    ]
    renderTab()

    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith('/assets/missing-asset'),
    )
    expect(
      useDialogStore().dialogStack.some(
        ({ key }) => key === PROJECT_ITEM_NOT_FOUND_DIALOG_KEY,
      ),
    ).toBe(true)
    expect(toastError).not.toHaveBeenCalled()
    expect(screen.getByTestId('lightbox-url').textContent).toBe('')
  })

  it('reports the error and shows an error toast without opening preview or not-found dialog when lookup returns 500', async () => {
    await selectNonDefaultProject()
    const toastError = vi.spyOn(useToast(), 'error')
    vi.spyOn(api, 'fetchApi').mockResolvedValueOnce(
      new Response(null, { status: 500 }),
    )
    useAssetsStore().outputAssets.items = [
      {
        ...folderAsset,
        id: 'server-error-asset',
        name: 'broken.png',
        user_metadata: { assetId: 'server-error-asset' },
      },
    ]
    renderTab()

    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

    await waitFor(() =>
      expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
        surface: 'assets',
        errorType: 'error_loading_project_asset',
        context: { status: 500 },
      }),
    )
    expect(toastError).toHaveBeenCalledWith("Couldn't open this item", {
      description: 'Something went wrong. Try again.',
    })
    expect(screen.getByTestId('lightbox-url').textContent).toBe('')
    expect(
      useDialogStore().dialogStack.some(
        ({ key }) => key === PROJECT_ITEM_NOT_FOUND_DIALOG_KEY,
      ),
    ).toBe(false)
  })

  it('reports the error and shows an error toast without opening preview or not-found dialog on network failure', async () => {
    await selectNonDefaultProject()
    const toastError = vi.spyOn(useToast(), 'error')
    const networkError = new TypeError('Failed to fetch')
    vi.spyOn(api, 'fetchApi').mockRejectedValueOnce(networkError)
    useAssetsStore().outputAssets.items = [
      {
        ...folderAsset,
        id: 'network-error-asset',
        name: 'offline.png',
        user_metadata: { assetId: 'network-error-asset' },
      },
    ]
    renderTab()

    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

    await waitFor(() =>
      expect(reportError).toHaveBeenCalledWith(networkError, {
        surface: 'assets',
        errorType: 'error_loading_project_asset',
      }),
    )
    expect(toastError).toHaveBeenCalledWith("Couldn't open this item", {
      description: 'Something went wrong. Try again.',
    })
    expect(screen.getByTestId('lightbox-url').textContent).toBe('')
    expect(
      useDialogStore().dialogStack.some(
        ({ key }) => key === PROJECT_ITEM_NOT_FOUND_DIALOG_KEY,
      ),
    ).toBe(false)
  })

  it('does not open preview, report an error, or show a toast when the asset lookup is aborted', async () => {
    await selectNonDefaultProject()
    const toastError = vi.spyOn(useToast(), 'error')
    const fetchSpy = vi
      .spyOn(api, 'fetchApi')
      .mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))
    useAssetsStore().outputAssets.items = [
      {
        ...folderAsset,
        id: 'aborted-asset',
        name: 'aborted.png',
        user_metadata: { assetId: 'aborted-asset' },
      },
    ]
    renderTab()
    vi.mocked(reportError).mockClear()

    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith('/assets/aborted-asset'),
    )
    expect(reportError).not.toHaveBeenCalled()
    expect(toastError).not.toHaveBeenCalled()
    expect(screen.getByTestId('lightbox-url').textContent).toBe('')
    expect(
      useDialogStore().dialogStack.some(
        ({ key }) => key === PROJECT_ITEM_NOT_FOUND_DIALOG_KEY,
      ),
    ).toBe(false)
  })

  it('opens the lightbox normally when the single-asset lookup succeeds in a non-default project', async () => {
    await selectNonDefaultProject()
    const fetchSpy = vi
      .spyOn(api, 'fetchApi')
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
    useAssetsStore().outputAssets.items = [
      {
        ...folderAsset,
        id: 'present-asset',
        name: 'present.png',
        user_metadata: { assetId: 'present-asset' },
      },
    ]
    renderTab()

    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith('/assets/present-asset'),
    )
    expect(screen.getByTestId('lightbox-url').textContent).toBeTruthy()
    expect(
      useDialogStore().dialogStack.some(
        ({ key }) => key === PROJECT_ITEM_NOT_FOUND_DIALOG_KEY,
      ),
    ).toBe(false)
  })

  it('does not intercept asset open with a lookup in the default project', async () => {
    await selectDefaultProject()
    const fetchSpy = vi.spyOn(api, 'fetchApi')
    useAssetsStore().outputAssets.items = [
      { ...folderAsset, id: 'default-asset', name: 'default.png' },
    ]
    renderTab()

    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(screen.getByTestId('lightbox-url').textContent).toBeTruthy()
  })

  it('renders assets created by another user returned by the server without client-side owner filtering', async () => {
    onTestFinished(() =>
      localStorage.removeItem('Comfy.Assets.Sidebar.ViewMode'),
    )
    await selectNonDefaultProject()
    useAssetsStore().outputAssets.items = [
      {
        id: 'own-asset',
        name: 'own-output.png',
        created_at: '2026-01-02T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
        project_id: 'proj-studio',
        tags: ['output'],
        user_metadata: { created_by: 'u-alice' },
      },
      {
        id: 'teammate-asset',
        name: 'teammate-output.png',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
        project_id: 'proj-studio',
        tags: ['output'],
        user_metadata: { created_by: 'u-bob' },
      },
    ]
    renderTab({ realList: true })

    await userEvent.click(screen.getByRole('button', { name: 'List view' }))

    expect(await screen.findByText('own-output.png')).toBeVisible()
    expect(await screen.findByText('teammate-output.png')).toBeVisible()
  })

  it.for([
    ['shows', true],
    ['hides', false],
  ] as const)(
    '%s Delete for a job-history output whose can_delete is %s',
    async ([, canDelete]) => {
      distribution.isCloud = false
      vi.mocked(projectsApi.list).mockResolvedValueOnce(
        listProjectsByRole.editor,
      )
      const projectsStore = useProjectsStore()
      await projectsStore.load()
      projectsStore.select('proj-studio')
      useAssetsStore().outputAssets.items = [
        {
          ...folderAsset,
          user_metadata: {
            ...folderAsset.user_metadata,
            can_delete: canDelete,
          },
        },
      ]
      renderTab()

      await fireEvent.contextMenu(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.copyJobId',
      })
      expect(
        screen.queryByRole('menuitem', {
          name: 'mediaAsset.actions.delete',
        }) !== null,
      ).toBe(canDelete)
    },
  )

  it.for([
    ['keeps', 'the parent drops off the page', [], true],
    ['hides', 'the refreshed parent denies it', [false], false],
  ] as const)(
    '%s Delete on a history folder child when %s',
    async ([, , refreshed, expected]) => {
      distribution.isCloud = false
      vi.mocked(projectsApi.list).mockResolvedValueOnce(
        listProjectsByRole.editor,
      )
      const projectsStore = useProjectsStore()
      await projectsStore.load()
      projectsStore.select('proj-studio')
      const parent = {
        ...folderAsset,
        user_metadata: { ...folderAsset.user_metadata, can_delete: true },
      }
      const assetsStore = useAssetsStore()
      assetsStore.outputAssets.items = [parent]
      vi.mocked(resolveOutputAssetItems).mockResolvedValue([
        {
          ...folderAsset,
          id: 'multi-output-child',
          user_metadata: {
            jobId: 'multi-output-job',
            nodeId: '1',
            subfolder: '',
          },
        },
      ])
      renderTab()
      await userEvent.click(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )
      await waitFor(() => expect(resolveOutputAssetItems).toHaveBeenCalled())

      assetsStore.outputAssets.items = refreshed.map((canDelete) => ({
        ...parent,
        user_metadata: { ...parent.user_metadata, can_delete: canDelete },
      }))
      await nextTick()

      await fireEvent.contextMenu(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.copyJobId',
      })
      expect(
        screen.queryByRole('menuitem', {
          name: 'mediaAsset.actions.delete',
        }) !== null,
      ).toBe(expected)
    },
  )

  it('ignores can_delete in user_metadata when the Assets API is on', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce(listProjectsByRole.editor)
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    useAssetsStore().outputAssets.items = [
      {
        ...folderAsset,
        can_modify: false,
        user_metadata: { ...folderAsset.user_metadata, can_delete: true },
      },
    ]
    renderTab()

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    await screen.findByRole('menuitem', {
      name: 'mediaAsset.actions.copyJobId',
    })
    expect(
      screen.queryByRole('menuitem', { name: 'mediaAsset.actions.delete' }),
    ).toBeNull()
  })

  it('keeps Delete on a job-history folder child when the job allows it', async () => {
    distribution.isCloud = false
    vi.mocked(projectsApi.list).mockResolvedValueOnce(listProjectsByRole.editor)
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    useAssetsStore().outputAssets.items = [
      {
        ...folderAsset,
        user_metadata: { ...folderAsset.user_metadata, can_delete: true },
      },
    ]
    vi.mocked(resolveOutputAssetItems).mockResolvedValue([
      {
        ...folderAsset,
        id: 'multi-output-child',
        user_metadata: {
          jobId: 'multi-output-job',
          nodeId: '1',
          subfolder: '',
        },
      },
    ])
    renderTab()
    await userEvent.click(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    await waitFor(() => expect(resolveOutputAssetItems).toHaveBeenCalled())

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    expect(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.delete',
      }),
    ).toBeVisible()
  })

  it('hides the Delete context menu item reactively when can_modify refreshes to false while the menu is open', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce(listProjectsByRole.editor)
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    const assetsStore = useAssetsStore()
    assetsStore.outputAssets.items = [{ ...folderAsset, can_modify: true }]
    renderTab()

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    expect(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.delete',
      }),
    ).toBeVisible()

    assetsStore.outputAssets.items = [{ ...folderAsset, can_modify: false }]
    await nextTick()

    expect(
      screen.queryByRole('menuitem', {
        name: 'mediaAsset.actions.delete',
      }),
    ).toBeNull()
  })

  async function selectTestProject(
    response: Awaited<ReturnType<typeof projectsApi.list>> | null,
    projectId: string | null,
  ) {
    if (!response || !projectId) return
    vi.mocked(projectsApi.list).mockResolvedValueOnce(response)
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select(projectId)
  }

  it.for([
    [
      'editor on own asset',
      listProjectsByRole.editor,
      'proj-studio',
      true,
      true,
    ],
    [
      'editor on another member asset',
      listProjectsByRole.editor,
      'proj-studio',
      false,
      false,
    ],
    [
      'project admin on another member asset',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      true,
      true,
    ],
    [
      'viewer with explicit can_modify true overrides read-only project',
      listProjectsByRole.viewer,
      'proj-studio',
      true,
      true,
    ],
    [
      'default project on own asset',
      listProjectsByRole.editor,
      'proj-default',
      true,
      true,
    ],
    ['projects off honors explicit can_modify false', null, null, false, false],
    [
      'projects off defaults to true when can_modify is absent',
      null,
      null,
      undefined,
      true,
    ],
  ] as const)(
    'gates single-asset context menu Delete by can_modify for %s',
    async ([, response, projectId, canModify, expected]) => {
      await selectTestProject(response, projectId)
      useAssetsStore().outputAssets.items = [
        { ...folderAsset, can_modify: canModify },
      ]
      renderTab()

      await fireEvent.contextMenu(
        screen.getByRole('button', { name: 'Enter output folder' }),
      )

      const deleteItem = screen.queryByRole('menuitem', {
        name: 'mediaAsset.actions.delete',
      })
      expect(deleteItem !== null).toBe(expected)
    },
  )

  it('updates folder children Delete visibility when parent can_modify refreshes without re-resolving', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce(listProjectsByRole.editor)
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    const parent = { ...folderAsset, can_modify: false }
    const child = {
      ...folderAsset,
      id: 'child-1',
      name: 'child-output.png',
    }
    vi.mocked(resolveOutputAssetItems).mockResolvedValueOnce([child])
    const assetsStore = useAssetsStore()
    assetsStore.outputAssets.items = [parent]
    renderTab()

    await userEvent.click(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    expect(resolveOutputAssetItems).toHaveBeenCalledTimes(1)

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    expect(
      screen.queryByRole('menuitem', { name: 'mediaAsset.actions.delete' }),
    ).toBeNull()

    assetsStore.outputAssets.items = [{ ...parent, can_modify: true }]
    await nextTick()

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    expect(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.delete',
      }),
    ).toBeVisible()
    expect(resolveOutputAssetItems).toHaveBeenCalledTimes(1)
  })

  it('applies latest parent can_modify when parent changes while folder resolution is in flight', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce(listProjectsByRole.editor)
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    const parent = { ...folderAsset, can_modify: false }
    const child = {
      ...folderAsset,
      id: 'child-in-flight',
      name: 'child-in-flight.png',
    }
    let resolveChildren!: (items: AssetItem[]) => void
    vi.mocked(resolveOutputAssetItems).mockReturnValueOnce(
      new Promise<AssetItem[]>((resolve) => {
        resolveChildren = resolve
      }),
    )
    const assetsStore = useAssetsStore()
    assetsStore.outputAssets.items = [parent]
    renderTab()

    const entering = userEvent.click(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    await waitFor(() => expect(resolveOutputAssetItems).toHaveBeenCalled())
    assetsStore.outputAssets.items = [{ ...parent, can_modify: true }]
    resolveChildren([child])
    await entering
    await nextTick()

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    expect(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.delete',
      }),
    ).toBeVisible()
  })

  it('hides Delete in an already-open folder child context menu when parent refreshes to can_modify false', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce(listProjectsByRole.editor)
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    const parent = { ...folderAsset, can_modify: true }
    const child = {
      ...folderAsset,
      id: 'child-open-menu',
      name: 'child-open.png',
    }
    vi.mocked(resolveOutputAssetItems).mockResolvedValueOnce([child])
    const assetsStore = useAssetsStore()
    assetsStore.outputAssets.items = [parent]
    renderTab()

    await userEvent.click(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    expect(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.delete',
      }),
    ).toBeVisible()

    assetsStore.outputAssets.items = [{ ...parent, can_modify: false }]
    await nextTick()

    expect(
      screen.queryByRole('menuitem', { name: 'mediaAsset.actions.delete' }),
    ).toBeNull()
  })

  it('hides bulk Delete in an open context menu when a selected asset refreshes to can_modify false', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce(listProjectsByRole.editor)
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    const first = {
      ...folderAsset,
      id: 'bulk-1',
      name: 'bulk-1.png',
      can_modify: true,
    }
    const second = {
      ...folderAsset,
      id: 'bulk-2',
      name: 'bulk-2.png',
      can_modify: true,
    }
    const assetsStore = useAssetsStore()
    assetsStore.outputAssets.items = [first, second]
    const selectionMock = useAssetSelection()
    vi.mocked(useAssetSelection).mockReturnValueOnce({
      ...selectionMock,
      isSelected: vi.fn(() => true),
      getSelectedAssets: vi.fn((assets: AssetItem[]) => assets),
    })
    renderTab()

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    expect(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.selection.deleteSelectedAll',
      }),
    ).toBeVisible()

    assetsStore.outputAssets.items = [first, { ...second, can_modify: false }]
    await nextTick()

    expect(
      screen.queryByRole('menuitem', {
        name: 'mediaAsset.selection.deleteSelectedAll',
      }),
    ).toBeNull()
  })

  it('keeps Delete hidden when folder parent flips from true to false and then leaves the list', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce(listProjectsByRole.editor)
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    const parent = { ...folderAsset, can_modify: true }
    const child = {
      ...folderAsset,
      id: 'child-disappeared-parent',
      name: 'child-gone.png',
    }
    vi.mocked(resolveOutputAssetItems).mockResolvedValueOnce([child])
    const assetsStore = useAssetsStore()
    assetsStore.outputAssets.items = [parent]
    renderTab()

    await userEvent.click(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    assetsStore.outputAssets.items = [{ ...parent, can_modify: false }]
    await nextTick()
    assetsStore.outputAssets.items = []
    await nextTick()

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    expect(
      screen.queryByRole('menuitem', { name: 'mediaAsset.actions.delete' }),
    ).toBeNull()
  })

  it('preserves a folder child explicit can_modify false even when parent can_modify is true', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce(listProjectsByRole.editor)
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    const parent = { ...folderAsset, can_modify: true }
    const child = {
      ...folderAsset,
      id: 'child-explicit-denied',
      name: 'child-explicit.png',
      can_modify: false,
    }
    vi.mocked(resolveOutputAssetItems).mockResolvedValueOnce([child])
    useAssetsStore().outputAssets.items = [parent]
    renderTab()

    await userEvent.click(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )
    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' }),
    )

    expect(
      screen.queryByRole('menuitem', { name: 'mediaAsset.actions.delete' }),
    ).toBeNull()
  })
})
