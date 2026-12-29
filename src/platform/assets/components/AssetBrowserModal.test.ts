import type { AssetItem } from '@comfyorg/assets-core/schema'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { i18n } from '@/i18n'
import AssetBrowserModal from '@/platform/assets/components/AssetBrowserModal.vue'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { AskAgentPortKey } from '@/platform/workflowErrors/askAgentPort'
import { useModelToNodeStore } from '@/stores/modelToNodeStore'

vi.mock(import('@comfyorg/telemetry'), { spy: true })

const trackSearchQuery = vi.fn()
beforeEach(() => {
  vi.mocked(useTelemetry).mockReturnValue(
    fromPartial<ReturnType<typeof useTelemetry>>({ trackSearchQuery }),
  )
})

const mockAssetsByKey = vi.hoisted(() => new Map<string, AssetItem[]>())
const mockLoadingByKey = vi.hoisted(() => new Map<string, boolean>())

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock<unknown>(import('@/platform/assets/composables/useModelTypes'), () => ({
  useModelTypes: () => ({
    fetchModelTypes: vi.fn().mockResolvedValue(undefined),
  }),
}))

vi.mock<unknown>(
  import('@comfyorg/design-system/layout/BaseModalLayout'),
  () => ({
    default: {
      name: 'BaseModalLayout',
      props: ['contentTitle'],
      emits: ['close'],
      template: `
      <div data-testid="base-modal-layout">
        <span data-testid="modal-title">{{ contentTitle }}</span>
        <div v-if="$slots.leftPanel" data-testid="left-panel">
          <slot name="leftPanel" />
        </div>
        <div data-testid="header">
          <slot name="header" />
        </div>
        <div v-if="$slots.contentFilter" data-testid="content-filter">
          <slot name="contentFilter" />
        </div>
        <div data-testid="content">
          <slot name="content" />
        </div>
        <slot name="rightPanel" />
      </div>
    `,
    },
  }),
)

vi.mock<unknown>(
  import('@comfyorg/design-system/navigation/LeftSidePanel'),
  () => ({
    default: {
      name: 'LeftSidePanel',
      props: ['modelValue', 'navItems'],
      emits: ['update:modelValue'],
      template: `
      <div data-testid="left-side-panel">
        <div v-if="$slots['header-title']" data-testid="header-title">
          <slot name="header-title" />
        </div>
        <template v-for="item in navItems" :key="item.id || item.title">
          <button
            v-if="item.id"
            @click="$emit('update:modelValue', item.id)"
            :data-testid="'nav-item-' + item.id"
            :class="{ active: modelValue === item.id }"
          >
            {{ item.label }}
          </button>
          <template v-else-if="item.items">
            <button
              v-for="child in item.items"
              :key="child.id"
              @click="$emit('update:modelValue', child.id)"
              :data-testid="'nav-item-' + child.id"
              :class="{ active: modelValue === child.id }"
            >
              {{ child.label }}
            </button>
          </template>
        </template>
      </div>
    `,
    },
  }),
)

vi.mock<unknown>(
  import('@/platform/assets/components/AssetFilterBar.vue'),
  () => ({
    default: {
      name: 'AssetFilterBar',
      props: ['assets'],
      emits: ['filter-change'],
      template: `
      <div data-testid="asset-filter-bar">
        Filter bar with {{ assets?.length ?? 0 }} assets
      </div>
    `,
    },
  }),
)

vi.mock<unknown>(import('@/platform/assets/components/AssetGrid.vue'), () => ({
  default: {
    name: 'AssetGrid',
    props: ['assets', 'loading'],
    emits: ['asset-select', 'asset-show-info'],
    template: `
      <div data-testid="asset-grid">
        <div
          v-for="asset in assets"
          :key="asset.id"
          @click="$emit('asset-select', asset)"
          @dblclick.stop="$emit('asset-show-info', asset)"
          :data-testid="'asset-' + asset.id"
          class="asset-card"
        >
          {{ asset.name }}
        </div>
        <div v-if="assets.length === 0" data-testid="empty-state">
          No assets found
          <slot name="emptyAction" />
        </div>
      </div>
    `,
  },
}))

vi.mock<unknown>(
  import('@/platform/assets/components/modelInfo/ModelInfoPanel.vue'),
  () => ({
    default: {
      props: ['asset'],
      template: '<div data-testid="model-info">{{ asset.name }}</div>',
    },
  }),
)

const flushPromises = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  vi.mocked(useModelToNodeStore().getCategoryForNodeType).mockImplementation(
    () => 'checkpoints',
  )
})

beforeEach(() => {
  const getAssets = vi.fn((key: string) => mockAssetsByKey.get(key) ?? [])
  const isModelLoading = vi.fn(
    (key: string) => mockLoadingByKey.get(key) ?? false,
  )
  vi.mocked(useAssetsStore().getAssets).mockImplementation(getAssets)
  vi.mocked(useAssetsStore().isModelLoading).mockImplementation(isModelLoading)
  vi.mocked(useAssetsStore().updateModelsForNodeType).mockResolvedValue(
    undefined,
  )
  vi.mocked(useAssetsStore().updateModelsForTag).mockResolvedValue(undefined)
})

describe('AssetBrowserModal', () => {
  const createTestAsset = (
    id: string,
    name: string,
    category: string,
  ): AssetItem => ({
    id,
    name,
    hash: `blake3:${id.padEnd(64, '0')}`,
    size: 1024000,
    mime_type: 'application/octet-stream',
    tags: ['models', category, 'test'],
    preview_url: `/api/assets/${id}/content`,
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    last_access_time: '2024-01-01T00:00:00Z',
    user_metadata: {
      description: `Test ${name}`,
      base_model: 'sd15',
    },
  })

  const askAgentPort = {
    canAskAgent: ref(false),
    askAgentAboutIssues: vi.fn(async () => {}),
  }

  function renderModal(props: Record<string, unknown>) {
    return render(AssetBrowserModal, {
      props,
      global: {
        plugins: [i18n],
        provide: { [AskAgentPortKey]: askAgentPort },
        stubs: {
          'i-lucide:folder': {
            template: '<div data-testid="folder-icon"></div>',
          },
        },
      },
    })
  }

  beforeEach(() => {
    mockAssetsByKey.clear()
    mockLoadingByKey.clear()
  })

  describe('asking the agent when a search finds nothing', () => {
    const askLink = () =>
      screen.queryByRole('button', { name: /ask agent to find/ })

    it('reports the search with its result count', async () => {
      trackSearchQuery.mockClear()
      askAgentPort.canAskAgent.value = false
      const user = userEvent.setup()
      renderModal({
        overrideAssets: [createTestAsset('a', 'Flux dev', 'checkpoints')],
      })

      await user.type(screen.getByRole('combobox'), 'flux')
      await waitFor(() =>
        expect(trackSearchQuery).toHaveBeenCalledExactlyOnceWith({
          surface: 'model_browser',
          query: 'flux',
          query_length: 4,
          result_count: 1,
          has_results: true,
        }),
      )
    })

    it('does not report a search that settles while assets are loading', async () => {
      trackSearchQuery.mockClear()
      askAgentPort.canAskAgent.value = false
      mockLoadingByKey.set('CheckpointLoaderSimple', true)
      vi.useFakeTimers({ shouldAdvanceTime: false })
      try {
        const user = userEvent.setup({
          advanceTimers: vi.advanceTimersByTime,
        })
        renderModal({ nodeType: 'CheckpointLoaderSimple' })

        await user.type(screen.getByRole('combobox'), 'flux')
        await vi.advanceTimersByTimeAsync(500)

        expect(trackSearchQuery).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })

    it('does not report a search after the asset list failed to load', async () => {
      trackSearchQuery.mockClear()
      askAgentPort.canAskAgent.value = false
      vi.mocked(useAssetsStore().getError).mockReturnValue(
        new Error('library unavailable'),
      )
      vi.useFakeTimers({ shouldAdvanceTime: false })
      try {
        const user = userEvent.setup({
          advanceTimers: vi.advanceTimersByTime,
        })
        renderModal({ nodeType: 'CheckpointLoaderSimple' })

        await user.type(screen.getByRole('combobox'), 'flux')
        await vi.advanceTimersByTimeAsync(500)

        expect(trackSearchQuery).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
        vi.mocked(useAssetsStore().getError).mockReturnValue(undefined)
      }
    })

    it('offers the agent and asks about the query, closing the browser', async () => {
      askAgentPort.canAskAgent.value = true
      const user = userEvent.setup()
      const onClose = vi.fn()
      renderModal({
        overrideAssets: [createTestAsset('a', 'Flux dev', 'checkpoints')],
        onClose,
      })

      await user.type(screen.getByRole('combobox'), 'juggernaut')
      await waitFor(() => expect(askLink()).toBeInTheDocument())
      await user.click(askLink()!)

      expect(askAgentPort.askAgentAboutIssues).toHaveBeenCalledWith(
        expect.objectContaining({
          entryPoint: 'model_search',
          label: 'juggernaut',
          problems: [
            expect.objectContaining({ details: 'Folder: checkpoints' }),
          ],
        }),
      )
      expect(onClose).toHaveBeenCalled()
    })

    it('closes the browser and hands the node pick to the agent when opened from a widget', async () => {
      askAgentPort.canAskAgent.value = true
      const user = userEvent.setup()
      const onClose = vi.fn()
      renderModal({
        nodeType: 'CheckpointLoaderSimple',
        pickingFor: {
          nodeId: '12',
          nodeTitle: 'Load Checkpoint',
          widgetName: 'ckpt_name',
        },
        overrideAssets: [createTestAsset('a', 'Flux dev', 'checkpoints')],
        onClose,
      })

      await user.type(screen.getByRole('combobox'), 'juggernaut')
      await waitFor(() => expect(askLink()).toBeInTheDocument())
      await user.click(askLink()!)

      expect(askAgentPort.askAgentAboutIssues).toHaveBeenCalledWith(
        expect.objectContaining({
          entryPoint: 'model_search',
          problems: [
            expect.objectContaining({
              nodeId: '12',
              nodeType: 'CheckpointLoaderSimple',
              nodeTitle: 'Load Checkpoint',
              details: expect.stringContaining('Widget: ckpt_name'),
            }),
          ],
        }),
      )
      expect(onClose).toHaveBeenCalled()
    })

    it('leaves the agent out when it is off', async () => {
      askAgentPort.canAskAgent.value = false
      const user = userEvent.setup()
      renderModal({
        overrideAssets: [createTestAsset('a', 'Flux dev', 'checkpoints')],
      })

      await user.type(screen.getByRole('combobox'), 'juggernaut')
      expect(await screen.findByTestId('empty-state')).toBeInTheDocument()
      expect(askLink()).not.toBeInTheDocument()
    })
  })

  it('removes focused model details when the accessible inventory changes', async () => {
    const user = userEvent.setup()
    const model = createTestAsset('private', 'Private workspace model', 'loras')
    const { rerender } = renderModal({ overrideAssets: [model] })

    await user.dblClick(screen.getByTestId('asset-private'))
    expect(screen.getByTestId('model-info')).toHaveTextContent(model.name)

    await rerender({ overrideAssets: [] })

    expect(screen.queryByTestId('asset-private')).not.toBeInTheDocument()
    expect(screen.queryByTestId('model-info')).not.toBeInTheDocument()
  })

  it('shows a list error alongside the available Release cards', async () => {
    mockAssetsByKey.set('tag:models', [
      createTestAsset('release', 'Release model', 'loras'),
    ])
    vi.mocked(useAssetsStore().getError).mockReturnValue(
      new Error('library unavailable'),
    )
    renderModal({ assetType: 'models' })
    await flushPromises()
    expect(screen.getByRole('alert')).toHaveTextContent('Some models')
    expect(screen.getByTestId('asset-release')).toBeDefined()
  })

  describe('Integration with useAssetBrowser', () => {
    it('passes filtered assets from composable to AssetGrid', async () => {
      const assets = [
        createTestAsset('asset1', 'Model A', 'checkpoints'),
        createTestAsset('asset2', 'Model B', 'loras'),
      ]
      mockAssetsByKey.set('CheckpointLoaderSimple', assets)

      renderModal({ nodeType: 'CheckpointLoaderSimple' })
      await flushPromises()

      expect(screen.getByTestId('asset-asset1')).toBeDefined()
      expect(screen.getByTestId('asset-asset2')).toBeDefined()
      /* oxlint-disable testing-library/no-node-access */
      expect(
        screen.getByTestId('asset-grid').querySelectorAll('.asset-card'),
      ).toHaveLength(2)
      /* oxlint-enable testing-library/no-node-access */
    })

    it('passes category-filtered assets to AssetFilterBar', async () => {
      const assets = [
        createTestAsset('c1', 'model.safetensors', 'checkpoints'),
        createTestAsset('l1', 'lora.pt', 'loras'),
      ]
      mockAssetsByKey.set('CheckpointLoaderSimple', assets)

      renderModal({
        nodeType: 'CheckpointLoaderSimple',
        showLeftPanel: true,
      })
      await flushPromises()

      expect(screen.getByTestId('asset-filter-bar').textContent).toContain(
        '2 assets',
      )
    })
  })

  describe('Data fetching', () => {
    it('triggers store refresh for node type on mount', async () => {
      const store = useAssetsStore()
      renderModal({ nodeType: 'CheckpointLoaderSimple' })
      await flushPromises()

      expect(store.updateModelsForNodeType).toHaveBeenCalledWith(
        'CheckpointLoaderSimple',
      )
    })

    it('displays cached assets immediately from store', async () => {
      const assets = [createTestAsset('asset1', 'Cached Model', 'checkpoints')]
      mockAssetsByKey.set('CheckpointLoaderSimple', assets)

      renderModal({ nodeType: 'CheckpointLoaderSimple' })

      expect(screen.getByTestId('asset-asset1')).toBeDefined()
      expect(screen.getByTestId('asset-asset1').textContent).toContain(
        'Cached Model',
      )
    })

    it('triggers store refresh for asset type (tag) on mount', async () => {
      const store = useAssetsStore()
      renderModal({ assetType: 'models' })
      await flushPromises()

      expect(store.updateModelsForTag).toHaveBeenCalledWith('models')
    })

    it('uses tag: prefix for cache key when assetType is provided', async () => {
      const assets = [createTestAsset('asset1', 'Tagged Model', 'models')]
      mockAssetsByKey.set('tag:models', assets)

      renderModal({ assetType: 'models' })
      await flushPromises()

      expect(screen.getByTestId('asset-asset1')).toBeDefined()
      expect(screen.getByTestId('asset-asset1').textContent).toContain(
        'Tagged Model',
      )
    })
  })

  describe('Asset Selection', () => {
    it('emits asset-select event when asset is selected', async () => {
      const user = userEvent.setup()
      const assets = [createTestAsset('asset1', 'Model A', 'checkpoints')]
      mockAssetsByKey.set('CheckpointLoaderSimple', assets)

      const onAssetSelect = vi.fn()
      renderModal({
        nodeType: 'CheckpointLoaderSimple',
        'onAsset-select': onAssetSelect,
      })
      await flushPromises()

      await user.click(screen.getByTestId('asset-asset1'))

      expect(onAssetSelect).toHaveBeenCalledWith(
        expect.objectContaining({ id: assets[0].id, name: assets[0].name }),
      )
    })

    it('executes onSelect callback when provided', async () => {
      const user = userEvent.setup()
      const assets = [createTestAsset('asset1', 'Model A', 'checkpoints')]
      mockAssetsByKey.set('CheckpointLoaderSimple', assets)

      const onSelect = vi.fn()
      renderModal({
        nodeType: 'CheckpointLoaderSimple',
        onSelect,
      })
      await flushPromises()

      await user.click(screen.getByTestId('asset-asset1'))

      expect(onSelect).toHaveBeenCalledWith(
        expect.objectContaining({ id: assets[0].id, name: assets[0].name }),
      )
    })
  })

  describe('Left Panel Conditional Logic', () => {
    it('hides left panel by default when showLeftPanel is undefined', async () => {
      renderModal({ nodeType: 'CheckpointLoaderSimple' })
      await flushPromises()

      expect(screen.queryByTestId('left-panel')).toBeNull()
    })

    it('shows left panel when showLeftPanel prop is explicitly true', async () => {
      renderModal({
        nodeType: 'CheckpointLoaderSimple',
        showLeftPanel: true,
      })
      await flushPromises()

      expect(screen.getByTestId('left-panel')).toBeDefined()
    })

    it('hides left panel when showLeftPanel is false', async () => {
      renderModal({
        nodeType: 'CheckpointLoaderSimple',
        showLeftPanel: false,
      })
      await flushPromises()

      expect(screen.queryByTestId('left-panel')).toBeNull()
    })
  })

  describe('Filter Options Reactivity', () => {
    it('updates filter options when category changes', async () => {
      const user = userEvent.setup()
      const assets = [
        createTestAsset('asset1', 'Model A', 'checkpoints'),
        createTestAsset('asset2', 'Model B', 'loras'),
      ]
      mockAssetsByKey.set('CheckpointLoaderSimple', assets)

      renderModal({
        nodeType: 'CheckpointLoaderSimple',
        showLeftPanel: true,
      })
      await flushPromises()

      expect(screen.getByTestId('asset-filter-bar').textContent).toContain(
        '2 assets',
      )

      await user.click(screen.getByTestId('nav-item-loras'))

      await waitFor(() => {
        expect(screen.getByTestId('asset-filter-bar').textContent).toContain(
          '1 assets',
        )
      })
    })
  })

  describe('Title Management', () => {
    it('passes custom title to BaseModalLayout when title prop provided', async () => {
      renderModal({
        nodeType: 'CheckpointLoaderSimple',
        title: 'Custom Title',
      })
      await flushPromises()

      expect(screen.getByTestId('modal-title').textContent).toBe('Custom Title')
    })

    it('passes computed contentTitle to BaseModalLayout when no title prop', async () => {
      const assets = [createTestAsset('asset1', 'Model A', 'checkpoints')]
      mockAssetsByKey.set('CheckpointLoaderSimple', assets)

      renderModal({ nodeType: 'CheckpointLoaderSimple' })
      await flushPromises()

      expect(screen.getByTestId('modal-title').textContent).toBe(
        'All Checkpoints',
      )
    })

    it('strips the model_type: prefix from the title when the flag is on', async () => {
      vi.mocked(useFeatureFlags().flags).supportsModelTypeTags = true
      const assets = [
        createTestAsset('asset1', 'Model A', 'model_type:checkpoints'),
      ]
      mockAssetsByKey.set('CheckpointLoaderSimple', assets)

      renderModal({ nodeType: 'CheckpointLoaderSimple' })
      await flushPromises()

      expect(screen.getByTestId('modal-title').textContent).toBe(
        'All Checkpoints',
      )
    })
  })
})
