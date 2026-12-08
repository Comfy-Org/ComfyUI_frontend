import userEvent from '@testing-library/user-event'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { useMediaAssetActions } from '@/platform/assets/composables/useMediaAssetActions'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import { openHdrViewer } from '@/services/hdrViewerService'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useDialogStore } from '@/stores/dialogStore'
import { mockPagedList } from '@/utils/__tests__/pagedListUtils'
import { pagedItems } from '@/utils/pagedList'

import AssetsSidebarTab from '@/platform/assets/components/sidebar/AssetsSidebarTab.vue'

const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => distribution)

beforeEach(() => {
  distribution.isCloud = false
  const store = useAssetsStore()
  Object.assign(store, {
    outputAssets: mockPagedList<AssetItem>({
      items: [folderAsset],
      loadMore: vi.fn(async () => false)
    })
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
    outputCount: 2
  }
}

vi.mock<unknown>(
  import('@/platform/assets/composables/useAssetGridSelection'),
  async () => {
    const { ref } = await import('vue')
    return {
      useAssetGridSelection: () => ({ marqueeStyle: ref(null) })
    }
  }
)

vi.mock<unknown>(
  import('@/platform/assets/composables/useAssetSelection'),
  async () => {
    const { ref } = await import('vue')

    return {
      useAssetSelection: () => ({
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
        deactivate: vi.fn()
      })
    }
  }
)

vi.mock(import('@/platform/assets/composables/useMediaAssetActions'))

vi.mock(import('@/platform/assets/adapters/outputAssetResolver'))

vi.mock(import('@/services/hdrViewerService'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      assetBrowser: { jobId: 'Job ID' },
      g: { copyJobId: 'Copy Job ID' },
      sideToolbar: {
        backToAssets: 'Back to all assets',
        closeSidebar: 'Close sidebar',
        mediaAssets: { title: 'Media Assets' },
        labels: { generated: 'Generated', imported: 'Imported' }
      }
    }
  }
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
  `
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
    </div>
  `
}

const mediaLightboxStub = {
  props: ['allGalleryItems', 'activeIndex'],
  template: `<div data-testid="lightbox-url" :data-display-name="String(allGalleryItems[activeIndex]?.filenameIsDisplayName)">{{ allGalleryItems[activeIndex]?.url }}</div>`
}

const assetDetailsModalStub = {
  props: ['asset'],
  emits: ['openControls', 'delete'],
  template: `<div data-testid="details-modal-asset">{{ asset?.name }}</div>
    <button v-if="asset" @click="$emit('openControls', asset)">Controls</button>
    <button v-if="asset" @click="$emit('delete', asset)">Delete</button>`
}

function renderTab({
  realTemplate = false,
  realList = false,
  sortable = false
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
                "<button @click=\"$emit('update:viewMode', 'list')\">List view</button>"
            }
          : sortable
            ? {
                emits: ['update:sortBy'],
                template:
                  "<button @click=\"$emit('update:sortBy', 'oldest')\">Oldest first</button>"
              }
            : true,
        VirtualGrid: {
          props: ['items', 'canLoadMore', 'onLoadMore'],
          template: `
            <div>
              <slot v-for="item in items" :key="item.key" name="item" :item="item" />
              <button :disabled="!canLoadMore" @click="onLoadMore()">Load more</button>
            </div>
          `
        },
        MediaAssetSelectionBar: true,
        MediaLightbox: mediaLightboxStub,
        AssetDetailsModal: assetDetailsModalStub
      }
    }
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
      localStorage.removeItem('Comfy.Assets.Sidebar.ViewMode')
    )
    const { outputAssets } = useAssetsStore()
    outputAssets.hasMore = true
    vi.mocked(resolveOutputAssetItems).mockResolvedValue([folderAsset])
    renderTab({ realList: true })

    await userEvent.click(
      screen.getByRole('button', { name: 'Enter output folder' })
    )
    await userEvent.click(screen.getByRole('button', { name: 'List view' }))

    expect(await screen.findByText('multi-output.png')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(outputAssets.loadMore).not.toHaveBeenCalled()

    await userEvent.click(
      screen.getByRole('button', { name: 'Back to all assets' })
    )
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(outputAssets.loadMore).toHaveBeenCalledOnce()
  })

  it('places accessible folder actions beside the job ID', async () => {
    vi.mocked(resolveOutputAssetItems).mockResolvedValue([folderAsset])
    renderTab()
    await userEvent.click(
      screen.getByRole('button', { name: 'Enter output folder' })
    )

    const folderTitle = screen.getByTestId('folder-title')
    const backButton = within(folderTitle).getByRole('button', {
      name: 'Back to all assets'
    })
    within(folderTitle).getByRole('button', {
      name: 'Copy Job ID'
    })
    const jobId = within(folderTitle).getByText('multi-output-job')

    expect(backButton).not.toHaveTextContent(/\S/)
    expect(jobId).toBeVisible()
    expect(screen.getByTestId('folder-controls')).not.toHaveTextContent(
      'Back to all assets'
    )

    await userEvent.click(backButton)
    expect(screen.getByText('Media Assets')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Back to all assets' })
    ).not.toBeInTheDocument()
    expect(screen.queryByText('multi-output-job')).not.toBeInTheDocument()
  })
})

it('gives the lightbox a playable URL for a video without a preview_url', async () => {
  useAssetsStore().outputAssets.items = [
    { ...folderAsset, id: 'clip', name: 'clip.mp4' }
  ]
  renderTab()

  await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

  expect(screen.getByTestId('lightbox-url').textContent).toBeTruthy()
})

it('opens a 3D asset through a URL that names its file when the assets API is on', async () => {
  distribution.isCloud = true
  useAssetsStore().outputAssets.items = [
    { ...folderAsset, id: 'mesh', name: 'mesh.glb' }
  ]
  renderTab()

  await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

  const { modelUrl } = useDialogStore().dialogStack.at(-1)?.contentProps ?? {}
  expect(
    new URL(String(modelUrl), location.href).searchParams.get('filename')
  ).toBe('mesh.glb')
})

it.for([
  { isCloud: true, expected: 'true' },
  { isCloud: false, expected: 'false' }
])(
  'marks the lightbox item filename as a display name only on Cloud ($isCloud)',
  async ({ isCloud, expected }) => {
    distribution.isCloud = isCloud
    useAssetsStore().outputAssets.items = [
      { ...folderAsset, id: 'clip', name: 'clip.mp4' }
    ]
    renderTab()

    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

    expect(
      screen.getByTestId('lightbox-url').getAttribute('data-display-name')
    ).toBe(expected)
  }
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
        preview_url: '/api/assets/sky-preview/content'
      }
    ]
    renderTab()

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' })
    )
    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.inspect'
      })
    )

    expect(openHdrViewer).toHaveBeenCalledWith(
      expect.stringMatching(
        /\/view\?filename=sky\.exr&type=output&subfolder=renders$/
      )
    )
  })

  it('inserts a loadable image as a node', async () => {
    const asset = { ...folderAsset, name: 'image.png' }
    useAssetsStore().outputAssets.items = [asset]
    renderTab()

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' })
    )
    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.insertAsNodeInWorkflow'
      })
    )

    expect(useMediaAssetActions().addWorkflow).toHaveBeenCalledWith(asset)
  })

  it('does not offer insertion for an unloadable file', async () => {
    useAssetsStore().outputAssets.items = [
      { ...folderAsset, name: 'result.txt' }
    ]
    renderTab()

    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' })
    )
    await screen.findByRole('menu')

    expect(
      screen.queryByRole('menuitem', {
        name: 'mediaAsset.actions.insertAsNodeInWorkflow'
      })
    ).not.toBeInTheDocument()
  })

  it('downloads grouped outputs through the multi-asset download action', async () => {
    renderTab()
    await fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Enter output folder' })
    )

    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: 'mediaAsset.actions.download'
      })
    )

    expect(useMediaAssetActions().downloadAssets).toHaveBeenCalledWith([
      folderAsset
    ])
  })

  it.for(['pointerDown', 'scroll'] as const)(
    'dismisses on outside %s',
    async (event) => {
      renderTab()
      await fireEvent.contextMenu(
        screen.getByRole('button', { name: 'Enter output folder' })
      )
      await screen.findByRole('menu')

      await fireEvent[event](
        screen.getByRole('heading', { name: 'Media Assets' })
      )

      await waitFor(() =>
        expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      )
    }
  )
})

describe('AssetsSidebarTab tab panel', () => {
  it('labels the asset list with the selected tab', async () => {
    renderTab()

    expect(
      screen.getByRole('tabpanel', { name: 'Generated' })
    ).toContainElement(screen.getByTestId('assets-grid'))

    await userEvent.click(screen.getByRole('tab', { name: 'Imported' }))

    expect(screen.getByRole('tabpanel', { name: 'Imported' })).toBeVisible()
  })

  it('keeps the panel in the tab order', () => {
    renderTab()

    expect(screen.getByRole('tabpanel', { name: 'Generated' })).toHaveAttribute(
      'tabindex',
      '0'
    )
  })
})

describe('AssetsSidebarTab asset details modal', () => {
  function enableFlags(...keys: string[]) {
    for (const key of keys) localStorage.setItem(`ff:${key}`, 'true')
    onTestFinished(() => {
      for (const key of keys) localStorage.removeItem(`ff:${key}`)
    })
  }

  async function openFirstAsset(name: string) {
    useAssetsStore().outputAssets.items = [{ ...folderAsset, id: name, name }]
    renderTab()
    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))
  }

  it('opens an image in the details modal when asset management is on', async () => {
    enableFlags('assets', 'asset_management')

    await openFirstAsset('photo.png')

    expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
      'photo.png'
    )
    expect(screen.getByTestId('lightbox-url')).toBeEmptyDOMElement()
  })

  it('loads the next page when the open asset is near the end of the list', async () => {
    enableFlags('assets', 'asset_management')
    const { outputAssets } = useAssetsStore()
    outputAssets.hasMore = true

    await openFirstAsset('photo.png')

    expect(outputAssets.loadMore).toHaveBeenCalled()
  })

  it('loads no further page from the modal when the list is not sorted newest first', async () => {
    enableFlags('assets', 'asset_management')
    const { outputAssets } = useAssetsStore()
    outputAssets.hasMore = true
    outputAssets.items = [
      { ...folderAsset, id: 'photo.png', name: 'photo.png' }
    ]
    renderTab({ sortable: true })
    await userEvent.click(screen.getByRole('button', { name: 'Oldest first' }))

    await userEvent.click(screen.getByRole('button', { name: 'Zoom' }))

    expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
      'photo.png'
    )
    expect(outputAssets.loadMore).not.toHaveBeenCalled()
  })

  it('loads no further page while the modal is closed', () => {
    enableFlags('assets', 'asset_management')
    const { outputAssets } = useAssetsStore()
    outputAssets.hasMore = true
    outputAssets.items = [
      { ...folderAsset, id: 'photo.png', name: 'photo.png' }
    ]

    renderTab()

    expect(outputAssets.loadMore).not.toHaveBeenCalled()
  })

  describe('after deleting the open asset', () => {
    async function deleteOpenAsset(dropsFromList: boolean) {
      enableFlags('assets', 'asset_management')
      const { outputAssets } = useAssetsStore()
      const invalidate = vi.spyOn(outputAssets, 'invalidate')
      vi.mocked(useMediaAssetActions().deleteAssets).mockImplementation(
        async () => {
          if (dropsFromList) outputAssets.items = []
          return 'complete'
        }
      )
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

  it('stays on the open asset and keeps the loaded pages when its deletion fails', async () => {
    enableFlags('assets', 'asset_management')
    const invalidate = vi.spyOn(useAssetsStore().outputAssets, 'invalidate')
    const deleteAssets = vi
      .mocked(useMediaAssetActions().deleteAssets)
      .mockResolvedValue('failed')
    await openFirstAsset('photo.png')
    invalidate.mockClear()

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(deleteAssets).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve))
    expect(invalidate).not.toHaveBeenCalled()
    expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
      'photo.png'
    )
  })

  it('stays on the open asset and reloads when only part of it was deleted', async () => {
    enableFlags('assets', 'asset_management')
    const invalidate = vi.spyOn(useAssetsStore().outputAssets, 'invalidate')
    vi.mocked(useMediaAssetActions().deleteAssets).mockResolvedValue('partial')
    await openFirstAsset('photo.png')
    invalidate.mockClear()

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith())
    expect(invalidate).not.toHaveBeenCalledWith([])
    expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
      'photo.png'
    )
  })

  it('ignores a second delete while the first is pending', async () => {
    enableFlags('assets', 'asset_management')
    let finish: (deleted: false) => void = () => {}
    const deleteAssets = vi
      .mocked(useMediaAssetActions().deleteAssets)
      .mockReturnValue(new Promise((resolve) => (finish = resolve)))
    await openFirstAsset('photo.png')
    deleteAssets.mockClear()

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    finish(false)

    expect(deleteAssets).toHaveBeenCalledOnce()
  })

  it('keeps the lightbox when asset management is off', async () => {
    enableFlags('assets')

    await openFirstAsset('photo.png')

    expect(screen.getByTestId('details-modal-asset')).toBeEmptyDOMElement()
    expect(screen.getByTestId('lightbox-url').textContent).toBeTruthy()
  })

  it('opens an HDR image in the details modal, and its viewer from Controls', async () => {
    enableFlags('assets', 'asset_management')

    await openFirstAsset('sky.exr')

    expect(screen.getByTestId('details-modal-asset')).toHaveTextContent(
      'sky.exr'
    )
    expect(openHdrViewer).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Controls' }))

    expect(openHdrViewer).toHaveBeenCalled()
  })

  it('keeps the HDR viewer for an HDR image when asset management is off', async () => {
    enableFlags('assets')

    await openFirstAsset('sky.exr')

    expect(screen.getByTestId('details-modal-asset')).toBeEmptyDOMElement()
    expect(openHdrViewer).toHaveBeenCalled()
  })
})
