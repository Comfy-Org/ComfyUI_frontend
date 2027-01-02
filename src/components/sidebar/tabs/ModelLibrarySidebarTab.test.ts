import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useNodeDragToCanvas } from '@/composables/node/useNodeDragToCanvas'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { assetService } from '@/platform/assets/services/assetService'
import { useAssetDownloadStore } from '@/platform/assets/stores/assetDownloadStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { AskAgentPortKey } from '@/platform/workflowErrors/askAgentPort'
import type { useDeploymentModelsFrame } from '@/platform/workspace/platformFrame/useDeploymentModelsFrame'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { ResourceState, useModelStore } from '@/stores/modelStore'
import type { ComfyModelDef, ModelFolder } from '@/stores/modelStore'
import { useModelToNodeStore } from '@/stores/modelToNodeStore'
import type { TreeExplorerNode } from '@/types/treeExplorerTypes'

import ModelLibrarySidebarTab from './ModelLibrarySidebarTab.vue'

vi.mock(import('@comfyorg/telemetry'), { spy: true })

const trackSearchQuery = vi.fn()
beforeEach(() => {
  vi.mocked(useTelemetry).mockReturnValue(
    fromPartial<ReturnType<typeof useTelemetry>>({ trackSearchQuery }),
  )
})

beforeEach(() => {
  vi.mocked(useModelStore().loadModels).mockResolvedValue([])
  vi.mocked(useModelStore().loadModelFolders).mockResolvedValue(true)
  vi.mocked(useModelStore().getLoadedModelFolder).mockResolvedValue(null)
  vi.mocked(useModelStore().refresh).mockResolvedValue(true)
  vi.mocked(useModelStore().refreshModelFolder).mockResolvedValue(undefined)
  useSettingStore().settingValues['Comfy.ModelLibrary.NameFormat'] = 'filename'
})

const {
  captureRoot,
  getRoot,
  resetRoot,
  captureExpandedKeys,
  getExpandedKeys,
  mockToggleNodeOnEvent,
} = vi.hoisted(() => {
  let capturedRoot: TreeExplorerNode | null = null
  let capturedExpandedKeys: Record<string, boolean> = {}
  return {
    captureRoot: (root: TreeExplorerNode) => {
      capturedRoot = root
    },
    getRoot: () => capturedRoot as TreeExplorerNode<ComfyModelDef>,
    resetRoot: () => {
      capturedRoot = null
    },
    captureExpandedKeys: (keys: Record<string, boolean>) => {
      capturedExpandedKeys = keys
    },
    getExpandedKeys: () => capturedExpandedKeys,
    mockToggleNodeOnEvent: vi.fn(),
  }
})

vi.mock(import('@/composables/node/useNodeDragToCanvas'))

const mockModel = fromPartial<ComfyModelDef>({
  key: 'checkpoints/model.safetensors',
  file_name: 'model.safetensors',
  simplified_file_name: 'model',
  title: 'Model',
  directory: 'checkpoints',
  searchable: ['checkpoints/model.safetensors'],
  load: () => Promise.resolve(),
})

vi.mock(import('@/composables/useFeatureFlags'))
type DeploymentModelsFrame = ReturnType<typeof useDeploymentModelsFrame>
const modelsFrame = vi.hoisted(() => ({
  deploymentId: undefined as DeploymentModelsFrame['bootDeploymentId']['value'],
}))
const showDeploymentUploadDialog = vi.hoisted(() => vi.fn())
vi.mock(import('@/platform/assets/composables/useModelUpload'), async () => {
  const { computed } = await import('vue')
  return {
    useModelUpload: () => ({
      isUploadButtonEnabled: computed(() => true),
      showUploadDialog: vi.fn(),
      showDeploymentUploadDialog,
    }),
  }
})
vi.mock(
  import('@/platform/workspace/platformFrame/useDeploymentModelsFrame'),
  async () => {
    const { computed } = await import('vue')
    return {
      useDeploymentModelsFrame: () => ({
        bootDeploymentId: computed(() => modelsFrame.deploymentId),
        addModels: vi.fn(() => true),
      }),
    }
  },
)
const mockExpandNode = vi.hoisted(() => vi.fn())
vi.mock<unknown>(import('@/composables/useTreeExpansion'), () => ({
  useTreeExpansion: () => ({
    expandNode: mockExpandNode,
    toggleNodeOnEvent: mockToggleNodeOnEvent,
  }),
}))

vi.mock<unknown>(import('@/components/common/TreeExplorer.vue'), async () => {
  const { watchEffect } = await import('vue')
  return {
    default: {
      name: 'TreeExplorer',
      template: '<div data-testid="tree-explorer" />',
      props: ['root', 'expandedKeys'],
      setup(props: {
        root: TreeExplorerNode
        expandedKeys: Record<string, boolean>
      }) {
        watchEffect(() => captureRoot(props.root))
        // The v-model record is shared with the component, so mutating the
        // captured object simulates user expand/collapse actions.
        watchEffect(() => captureExpandedKeys(props.expandedKeys))
      },
    },
  }
})

vi.mock<unknown>(
  import('@comfyorg/design-system/navigation/SidebarTopArea'),
  () => ({
    default: { name: 'SidebarTopArea', template: '<div><slot /></div>' },
  }),
)

vi.mock<unknown>(import('./SidebarTabTemplate.vue'), () => ({
  default: {
    name: 'SidebarTabTemplate',
    template:
      '<div><slot name="tool-buttons" /><slot name="header" /><slot name="body" /></div>',
  },
}))

vi.mock<unknown>(import('./modelLibrary/ElectronDownloadItems.vue'), () => ({
  default: { name: 'ElectronDownloadItems', template: '<div />' },
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      sideToolbar: {
        modelLibraryTab: { noMatch: 'No models match “{query}”' },
      },
      modelSearch: {
        askAgent: { findAndDownload: 'Ask agent to find and download it' },
      },
    },
  },
})

const askAgentPort = {
  canAskAgent: ref(false),
  askAgentAboutIssues: vi.fn(async () => {}),
}

describe('ModelLibrarySidebarTab', () => {
  beforeEach(() => {
    resetRoot()
    useAssetDownloadStore().lastCompletedDownload = null
    useSettingStore().settingValues['Comfy.ModelLibrary.AutoLoadAll'] = false
    Object.assign(useModelStore(), { models: [mockModel] })
    modelsFrame.deploymentId = undefined
  })

  function renderComponent() {
    return render(ModelLibrarySidebarTab, {
      global: {
        plugins: [i18n],
        stubs: { teleport: true },
        provide: { [AskAgentPortKey]: askAgentPort },
      },
    })
  }

  describe('asking the agent', () => {
    async function searchFor(query: string) {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderComponent()
      await nextTick()
      await user.type(screen.getByRole('combobox'), query)
      await vi.advanceTimersByTimeAsync(300)
      return user
    }
    const askRow = () =>
      screen.queryByRole('button', {
        name: 'Ask agent to find and download it',
      })

    it('says nothing matched and offers the agent', async () => {
      askAgentPort.canAskAgent.value = true
      const user = await searchFor('juggernaut')

      expect(
        screen.getByText('No models match “juggernaut”'),
      ).toBeInTheDocument()
      await user.click(askRow()!)

      expect(askAgentPort.askAgentAboutIssues).toHaveBeenCalledWith(
        expect.objectContaining({
          entryPoint: 'model_search',
          label: 'juggernaut',
        }),
      )
    })

    it('offers the agent after matching models', async () => {
      askAgentPort.canAskAgent.value = true
      await searchFor('model')

      expect(screen.queryByText(/No models match/)).not.toBeInTheDocument()
      expect(askRow()).toBeInTheDocument()
    })

    function setFolderState(state: ResourceState) {
      Object.assign(useModelStore(), {
        modelFolders: [
          fromPartial<ModelFolder>({
            directory: 'checkpoints',
            key: 'checkpoints/',
            models: {},
            state,
          }),
        ],
      })
    }

    it('reports the search with its result count', async () => {
      trackSearchQuery.mockClear()
      askAgentPort.canAskAgent.value = false
      setFolderState(ResourceState.Loaded)
      await searchFor('juggernaut')
      await vi.advanceTimersByTimeAsync(500)

      expect(trackSearchQuery).toHaveBeenCalledExactlyOnceWith({
        surface: 'model_sidebar',
        query: 'juggernaut',
        query_length: 10,
        result_count: 0,
        has_results: false,
      })
    })

    it('does not report a search that settles while models are loading', async () => {
      trackSearchQuery.mockClear()
      askAgentPort.canAskAgent.value = false
      setFolderState(ResourceState.Loading)
      await searchFor('juggernaut')
      await vi.advanceTimersByTimeAsync(500)

      expect(trackSearchQuery).not.toHaveBeenCalled()
    })

    it('says nothing matched without the agent when it is off', async () => {
      askAgentPort.canAskAgent.value = false
      await searchFor('juggernaut')

      expect(
        screen.getByText('No models match “juggernaut”'),
      ).toBeInTheDocument()
      expect(askRow()).not.toBeInTheDocument()
    })
  })

  it('renders search input', () => {
    renderComponent()
    expect(screen.getByRole('combobox')).toBeInTheDocument()
  })

  it('offers no plus off a custom deployment', () => {
    renderComponent()

    expect(
      screen.queryByTestId('model-library-add-to-deployment'),
    ).not.toBeInTheDocument()
  })

  it('opens the upload dialog onto the deployment from the plus', async () => {
    modelsFrame.deploymentId = 'dep-1'
    renderComponent()

    await userEvent.click(
      screen.getByRole('button', {
        name: 'sideToolbar.addModelsToDeployment',
      }),
    )

    expect(showDeploymentUploadDialog).toHaveBeenCalledOnce()
  })

  it.for([
    { label: 'off a custom deployment', deployment: undefined, flag: true },
    { label: 'with library models off', deployment: 'dep-1', flag: false },
  ])('shows no workspace library $label', ({ deployment, flag }) => {
    modelsFrame.deploymentId = deployment
    vi.mocked(useFeatureFlags().flags).runtimeLibraryModelsEnabled = flag
    renderComponent()

    expect(
      screen.queryByTestId('workspace-library-section'),
    ).not.toBeInTheDocument()
    expect(screen.getByTestId('tree-explorer')).toBeInTheDocument()
  })

  it('shows the workspace library on a custom deployment', () => {
    modelsFrame.deploymentId = 'dep-1'
    vi.mocked(useFeatureFlags().flags).runtimeLibraryModelsEnabled = true
    renderComponent()

    expect(screen.getByTestId('workspace-library-section')).toBeInTheDocument()
    expect(screen.getByTestId('tree-explorer')).toBeInTheDocument()
  })

  describe('workspace library', () => {
    const library = new Map<string, string[]>()

    beforeEach(() => {
      library.clear()
      vi.spyOn(assetService, 'getWorkspaceLibraryModels').mockImplementation(
        async (folder) => ({ names: library.get(folder) ?? [], blocked: [] }),
      )
      modelsFrame.deploymentId = 'dep-1'
      vi.mocked(useFeatureFlags().flags).runtimeLibraryModelsEnabled = true
      Object.assign(useTeamWorkspaceStore(), { workspaceId: 'ws-1' })
      useDeploymentPickStore().bootDeployment = {
        deployment_id: 'dep-1',
        release_id: 'release-1',
        status: 'ready',
        can_start: false,
        created_at: '2026-10-01T00:00:00Z',
      }
      Object.assign(useModelStore(), {
        modelFolders: [fromPartial<ModelFolder>({ directory: 'loras' })],
        visibleModelFolders: [],
      })
    })

    it('reads the workspace library again on Refresh', async () => {
      library.set('loras', ['alpha.safetensors'])
      const user = userEvent.setup()
      renderComponent()

      await user.click(
        screen.getByRole('button', {
          name: 'sideToolbar.workspaceLibrary.title',
        }),
      )
      expect(
        await screen.findByRole('button', { name: 'alpha.safetensors' }),
      ).toBeInTheDocument()

      library.set('loras', ['gamma.safetensors'])
      await user.click(screen.getByRole('button', { name: 'g.refresh' }))

      expect(
        await screen.findByRole('button', { name: 'gamma.safetensors' }),
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'alpha.safetensors' }),
      ).not.toBeInTheDocument()
    })

    it('hides workspace models the search does not match', async () => {
      library.set('loras', ['alpha.safetensors', 'beta.safetensors'])
      const user = userEvent.setup()
      renderComponent()

      await user.click(
        screen.getByRole('button', {
          name: 'sideToolbar.workspaceLibrary.title',
        }),
      )
      expect(
        await screen.findByRole('button', { name: 'beta.safetensors' }),
      ).toBeInTheDocument()

      await user.type(screen.getByRole('combobox'), 'alpha')
      await vi.advanceTimersByTimeAsync(300)

      expect(
        screen.getByRole('button', { name: 'alpha.safetensors' }),
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'beta.safetensors' }),
      ).not.toBeInTheDocument()
    })
  })

  it('starts a ghost drag carrying the widget value to fill on placement', async () => {
    const mockNodeDef = fromPartial<ComfyNodeDefImpl>({
      name: 'CheckpointLoaderSimple',
    })

    vi.mocked(useModelToNodeStore().getNodeProvider).mockReturnValue({
      nodeDef: mockNodeDef,
      key: 'ckpt_name',
    })

    renderComponent()
    await nextTick()

    const root = getRoot()
    const checkpointsFolder = root.children?.[0]
    const modelLeaf = checkpointsFolder?.children?.[0]

    expect(modelLeaf?.label).toBe('model')
    expect(modelLeaf?.leaf).toBe(true)

    const mockEvent = new MouseEvent('click')
    await modelLeaf?.handleClick?.(mockEvent)

    expect(useModelToNodeStore().getNodeProvider).toHaveBeenCalledWith(
      'checkpoints',
    )
    expect(useNodeDragToCanvas().startDrag).toHaveBeenCalledWith(mockNodeDef, {
      widgetValues: [{ selector: 'ckpt_name', value: 'model.safetensors' }],
      source: 'sidebar_drag',
    })
  })

  it('loads model metadata once its folder is expanded', async () => {
    const load = vi.fn()
    Object.assign(useModelStore(), {
      models: [
        fromPartial<ComfyModelDef>({
          key: 'checkpoints/model.safetensors',
          directory: 'checkpoints',
          searchable: ['checkpoints/model.safetensors'],
          load,
        }),
      ],
    })
    renderComponent()
    await nextTick()
    expect(load).not.toHaveBeenCalled()

    const root = getRoot()
    const checkpointsFolder = root.children?.[0]
    getExpandedKeys()[checkpointsFolder?.key ?? ''] = true
    await nextTick()

    expect(load).toHaveBeenCalledOnce()
  })

  it('toggles folder expansion on click', async () => {
    renderComponent()
    await nextTick()

    const root = getRoot()
    const checkpointsFolder = root.children?.[0]
    const mockEvent = new MouseEvent('click')

    await checkpointsFolder?.handleClick?.(mockEvent)

    expect(mockToggleNodeOnEvent).toHaveBeenCalled()
  })

  it('refreshes the affected folder when an asset download completes', async () => {
    renderComponent()
    await nextTick()

    expect(useModelStore().refreshModelFolder).not.toHaveBeenCalled()

    useAssetDownloadStore().lastCompletedDownload = {
      taskId: 'task-1',
      modelType: 'checkpoints',
      timestamp: Date.now(),
    }
    await nextTick()

    expect(useModelStore().refreshModelFolder).toHaveBeenCalledWith(
      'checkpoints',
    )
  })

  it('does not refresh when no download has completed', async () => {
    renderComponent()
    await nextTick()

    expect(useModelStore().refreshModelFolder).not.toHaveBeenCalled()
  })

  describe('search', () => {
    it('updates active search results when a reload adds a matching model', async () => {
      const user = userEvent.setup()
      renderComponent()
      await nextTick()

      await user.type(screen.getByRole('combobox'), 'model')
      await vi.advanceTimersByTimeAsync(300)

      expect(useModelStore().loadModels).toHaveBeenCalled()
      const leafLabels = () => {
        const { children: folders = [] } = getRoot()
        return folders.flatMap(({ children: leaves = [] }) =>
          leaves.map((leaf) => leaf.label),
        )
      }
      expect(leafLabels()).toEqual(['model'])

      // A completed scan reloads the store while the search is still active.
      Object.assign(useModelStore(), {
        models: [
          ...useModelStore().models,
          fromPartial<ComfyModelDef>({
            key: 'checkpoints/model-new.safetensors',
            file_name: 'model-new.safetensors',
            simplified_file_name: 'model-new',
            title: 'Model New',
            directory: 'checkpoints',
            searchable: ['checkpoints/model-new.safetensors'],
            load: () => Promise.resolve(),
          }),
        ],
      })
      await nextTick()

      expect(leafLabels()).toEqual(['model', 'model-new'])
    })

    it('leaves the tree untouched until the debounced search event fires', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderComponent()
      await nextTick()

      // Raw keystrokes update the input model only; a non-matching query
      // would empty the tree if it drove the derivation directly.
      await user.type(screen.getByRole('combobox'), 'zzz')
      await vi.advanceTimersByTimeAsync(299)

      const leafLabels = () => {
        const { children: folders = [] } = getRoot()
        return folders.flatMap(({ children: leaves = [] }) =>
          leaves.map((leaf) => leaf.label),
        )
      }
      expect(leafLabels()).toEqual(['model'])

      await vi.advanceTimersByTimeAsync(1)

      expect(leafLabels()).toEqual([])
    })
  })

  describe('search scale limits', () => {
    it('caps rendered search results and shows the hint', async () => {
      const user = userEvent.setup()
      renderComponent()
      await nextTick()
      Object.assign(useModelStore(), {
        models: [
          ...useModelStore().models,
          ...Array.from({ length: 520 }, (_, i) =>
            fromPartial<ComfyModelDef>({
              key: `checkpoints/bulk-${i}.safetensors`,
              file_name: `bulk-${i}.safetensors`,
              simplified_file_name: `bulk-${i}`,
              title: `bulk-${i}`,
              directory: 'checkpoints',
              searchable: [`checkpoints/bulk-${i}.safetensors`],
              load: () => Promise.resolve(),
            }),
          ),
        ],
      })

      await user.type(screen.getByRole('combobox'), 'bulk')
      await vi.advanceTimersByTimeAsync(300)

      const { children: folders = [] } = getRoot()
      const leafCount = folders.flatMap(
        ({ children: leaves = [] }) => leaves,
      ).length
      expect(leafCount).toBe(500)
      expect(
        screen.getByText('sideToolbar.searchResultsCapped'),
      ).toBeInTheDocument()
    })

    it('keeps exact matches within the cap ahead of typo matches', async () => {
      const user = userEvent.setup()
      renderComponent()
      await nextTick()
      const model = (name: string) =>
        fromPartial<ComfyModelDef>({
          key: `checkpoints/${name}.safetensors`,
          file_name: `${name}.safetensors`,
          simplified_file_name: name,
          title: name,
          directory: 'checkpoints',
          searchable: [`checkpoints/${name}.safetensors`],
          load: () => Promise.resolve(),
        })
      Object.assign(useModelStore(), {
        models: [
          ...Array.from({ length: 520 }, (_, i) => model(`smapler-${i}`)),
          model('sampler-exact'),
        ],
      })

      await user.type(screen.getByRole('combobox'), 'sampler')
      await vi.advanceTimersByTimeAsync(300)

      const { children: folders = [] } = getRoot()
      const leafLabels = folders.flatMap(({ children: leaves = [] }) =>
        leaves.map((leaf) => leaf.label),
      )
      expect(leafLabels).toHaveLength(500)
      expect(leafLabels).toContain('sampler-exact')
    })

    it('does not re-expand a collapsed folder when a reload lands mid-search', async () => {
      const user = userEvent.setup()
      renderComponent()
      await nextTick()

      await user.type(screen.getByRole('combobox'), 'model')
      await vi.advanceTimersByTimeAsync(300)
      await nextTick()
      // The query's initial result folders auto-expand.
      expect(getExpandedKeys()['root/checkpoints']).toBe(true)

      // The user collapses the folder mid-search.
      delete getExpandedKeys()['root/checkpoints']

      // A background reload adds another matching model to that folder; the
      // tree data updates but the manual collapse is preserved.
      Object.assign(useModelStore(), {
        models: [
          ...useModelStore().models,
          fromPartial<ComfyModelDef>({
            key: 'checkpoints/model-late.safetensors',
            file_name: 'model-late.safetensors',
            simplified_file_name: 'model-late',
            title: 'Model Late',
            directory: 'checkpoints',
            searchable: ['checkpoints/model-late.safetensors'],
            load: () => Promise.resolve(),
          }),
        ],
      })
      await nextTick()
      await nextTick()

      expect(getExpandedKeys()['root/checkpoints']).toBeUndefined()
    })

    it('expands a result folder first surfaced by a mid-search reload', async () => {
      const user = userEvent.setup()
      renderComponent()
      await nextTick()

      // No prefix of the query matches the existing model, so the result
      // tree stays empty and no folder has auto-expanded yet.
      await user.type(screen.getByRole('combobox'), 'zzz')
      await vi.advanceTimersByTimeAsync(300)
      await nextTick()
      expect(getExpandedKeys()['root/checkpoints']).toBeUndefined()

      // A scan completes mid-search and surfaces the first match; its
      // folder must render expanded or the result hides in a collapsed
      // node.
      Object.assign(useModelStore(), {
        models: [
          ...useModelStore().models,
          fromPartial<ComfyModelDef>({
            key: 'checkpoints/zzz-model.safetensors',
            file_name: 'zzz-model.safetensors',
            simplified_file_name: 'zzz-model',
            title: 'Zzz Model',
            directory: 'checkpoints',
            searchable: ['checkpoints/zzz-model.safetensors'],
            load: () => Promise.resolve(),
          }),
        ],
      })
      await nextTick()
      await nextTick()

      expect(getExpandedKeys()['root/checkpoints']).toBe(true)
    })
  })

  describe('asset mode', () => {
    it('surfaces an error toast when the eager load fails on mount', async () => {
      vi.mocked(useFeatureFlags().flags).assetsEnabled = true
      vi.mocked(useModelStore().loadModels).mockRejectedValueOnce(
        new Error('walk failed'),
      )

      renderComponent()
      await nextTick()
      await nextTick()

      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          description: 'sideToolbar.modelLibraryLoadFailed',
          kind: 'error',
        }),
      ])
    })

    it('surfaces an error toast when the folder list cannot be read', async () => {
      vi.mocked(useFeatureFlags().flags).assetsEnabled = true
      Object.assign(useModelStore(), { modelFoldersLoadFailed: true })

      renderComponent()
      await nextTick()
      await nextTick()

      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          description: 'sideToolbar.modelLibraryLoadFailed',
          kind: 'error',
        }),
      ])
    })

    it('hides the load-all button and eager-loads models on mount', async () => {
      vi.mocked(useFeatureFlags().flags).assetsEnabled = true
      renderComponent()
      await nextTick()

      expect(screen.queryByLabelText('g.loadAllFolders')).toBeNull()
      expect(screen.getByLabelText('g.refresh')).toBeInTheDocument()
      expect(useModelStore().loadModels).toHaveBeenCalledTimes(1)
    })

    it('legacy mode keeps the load-all button and stays lazy by default', async () => {
      renderComponent()
      await nextTick()

      expect(screen.getByLabelText('g.loadAllFolders')).toBeInTheDocument()
      expect(useModelStore().loadModels).not.toHaveBeenCalled()
    })

    it('legacy mode still honors AutoLoadAll', async () => {
      useSettingStore().settingValues['Comfy.ModelLibrary.AutoLoadAll'] = true
      renderComponent()
      await nextTick()

      expect(useModelStore().loadModels).toHaveBeenCalledTimes(1)
    })
  })
})
