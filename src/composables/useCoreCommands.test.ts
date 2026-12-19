import { useDialogService } from '@/services/dialogService'
import { useToast } from '@/components/ui/toast/toastStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useNewTabStartStore } from '@/platform/workflow/management/stores/newTabStartStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { pick } from 'es-toolkit'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { zClipboardItems } from '@comfyorg/graph-model/workflowSchema'
import { CANVAS_CLIPBOARD_KEY } from '@/core/graph/clipboard/clipboardStorage'
import { createCanvas } from '@/lib/litegraph/src/__fixtures__/canvasHarness'

import { i18n } from '@/i18n'
import { useTelemetry } from '@comfyorg/telemetry'

import { useSubscriptionPaywall } from '@/platform/billing/composables/useSubscriptionPaywall'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useCoreCommands } from '@/composables/useCoreCommands'
import { useExternalLink } from '@/composables/useExternalLink'
import {
  LGraphEventMode,
  LGraphGroup,
  LGraphNode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'

import type { AssetItem } from '@comfyorg/assets-core/schema'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useQueueSettingsStore } from '@/platform/queue/stores/queueSettingsStore'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import * as projectPermissions from '@/platform/workspace/projects/useProjectPermissions'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { LGraph } from '@/lib/litegraph/src/LGraph'
import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { useLinkSelectionStore } from '@/stores/linkSelectionStore'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { app } from '@/scripts/app'
import { useModelStore } from '@/stores/modelStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { resetOnboardingState } from '@/platform/onboarding/onboardingReset'
import {
  useCanvasStore,
  useTitleEditorStore
} from '@/renderer/core/canvas/canvasStore'
import { useThemeStore } from '@/platform/theme/themeStore'
import {
  DEFAULT_DARK_THEME_PRESET,
  DEFAULT_LIGHT_THEME_PRESET
} from '@comfyorg/theme-core/builtInThemePresets'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { useLitegraphService } from '@/services/litegraphService'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { createMockLGraphNode } from '@/utils/__tests__/litegraphTestUtils'
import { fromPartial } from '@total-typescript/shoehorn'

vi.mock(import('@/core/graph/subgraph/promotionUtils'), { spy: true })

vi.mock<unknown>(
  import('@/components/sidebar/tabs/ModelLibrarySidebarTab.vue'),
  () => ({ default: {} })
)

vi.mock<unknown>(import('@/scripts/app'), () => {
  const mockGraphClear = vi.fn()
  const mockDs = {
    scale: 1,
    element: { width: 800, height: 600 } as Pick<
      HTMLCanvasElement,
      'width' | 'height'
    >,
    changeScale: vi.fn()
  }
  const mockCanvas = {
    subgraph: undefined,
    selectedItems: new Set(),
    selectItems: vi.fn(),
    select: vi.fn(),
    deleteSelected: vi.fn(),
    selectOnly: false,
    state: { selectionChanged: false },
    graph: {
      add: vi.fn(),
      convertToSubgraph: vi.fn(() => ({ node: {} }))
    },
    canvas: {
      dispatchEvent: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    },
    read_only: false,
    ds: mockDs,
    setDirty: vi.fn()
  }

  return {
    app: {
      clean: vi.fn(() => {
        mockGraphClear()
      }),
      openClipspace: vi.fn(),
      queuePrompt: vi.fn().mockResolvedValue(true),
      refreshComboInNodes: vi.fn().mockResolvedValue(undefined),
      canvas: mockCanvas,
      rootGraph: {
        clear: mockGraphClear
      }
    }
  }
})

vi.mock(import('@/scripts/api'))

beforeEach(() => {
  vi.mocked(api.apiURL).mockReturnValue('http://localhost:8188')
  vi.mocked(api.getServerFeature).mockReturnValue(false)
})

const mockDistributionState = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockDistributionState.isCloud
  }
}))

vi.mock(import('firebase/auth'))

vi.mock(import('@/platform/workflow/core/services/workflowService'))

vi.mock(import('@/services/dialogService'))

vi.mock(import('@/platform/onboarding/onboardingReset'))

vi.mock(import('@/services/litegraphService'))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@/platform/settings/composables/useSettingsDialog'))

vi.mock(import('@/composables/useFeatureFlags'))
const mockAssetBrowse = vi.hoisted(() =>
  vi.fn<(options: { onAssetSelected?: (asset: AssetItem) => void }) => void>()
)
vi.mock<unknown>(
  import('@/platform/assets/composables/useAssetBrowserDialog'),
  () => ({
    useAssetBrowserDialog: vi.fn(() => ({ browse: mockAssetBrowse }))
  })
)

const mockStartModelNodeDrag = vi.hoisted(() => vi.fn())
vi.mock(
  import('@/platform/assets/integration/startModelNodeDragFromAsset'),
  () => ({
    startModelNodeDragFromAsset: mockStartModelNodeDrag
  })
)

const mockChangeTracker = vi.hoisted(() => ({
  captureCanvasState: vi.fn(),
  undo: vi.fn(),
  redo: vi.fn()
}))

const mockUnpackSubgraph = vi.hoisted(() => vi.fn())
vi.mock<unknown>(import('@/composables/graph/useSubgraphOperations'), () => ({
  useSubgraphOperations: () => ({ unpackSubgraph: mockUnpackSubgraph })
}))

let mockWorkflowStore: ReturnType<typeof useWorkflowStore>

vi.mock(import('@/platform/auth/composables/useAuthActions'))

vi.mock(import('@/platform/billing/subscription/composables/useSubscription'))

const mockBillingState = vi.hoisted(() => ({
  canAccessSubscriptionFeatures: true,
  subscriptionTier: null as string | null,
  hasFunds: false,
  subscriptionState: null as string | null,
  initialized: true,
  routing: 'workspace' as 'workspace' | 'unknown',
  onInitialize: null as (() => void) | null
}))
vi.mock<unknown>(
  import('@/platform/billing/composables/useBillingContext'),
  () => ({
    useBillingContext: vi.fn(() => ({
      isInitialized: {
        get value() {
          return mockBillingState.initialized
        }
      },
      initialize: vi.fn(async () => {
        mockBillingState.onInitialize?.()
      }),
      type: {
        get value() {
          return mockBillingState.routing
        }
      },
      canAccessSubscriptionFeatures: {
        get value() {
          return mockBillingState.canAccessSubscriptionFeatures
        }
      },
      subscriptionState: {
        get value() {
          return mockBillingState.subscriptionState
        }
      },
      subscription: {
        get value() {
          return mockBillingState.subscriptionTier || mockBillingState.hasFunds
            ? {
                tier: mockBillingState.subscriptionTier,
                isActive: false,
                hasFunds: mockBillingState.hasFunds
              }
            : null
        }
      }
    }))
  })
)

vi.mock(import('@/platform/billing/composables/useSubscriptionPaywall'))

describe('useCoreCommands', () => {
  const createMockNode = (id: number, comfyClass: string): LGraphNode => {
    const baseNode = createMockLGraphNode({ id })
    return Object.assign(baseNode, {
      constructor: {
        ...baseNode.constructor,
        comfyClass
      }
    })
  }

  const createMockSubgraph = () => {
    const mockNodes = [
      createMockNode(1, 'SubgraphInputNode'),
      createMockNode(2, 'SubgraphOutputNode'),
      createMockNode(3, 'SomeUserNode'),
      createMockNode(4, 'AnotherUserNode')
    ]

    return {
      nodes: mockNodes,
      remove: vi.fn(),
      events: {
        dispatch: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      },
      name: 'test-subgraph',
      inputNode: undefined,
      outputNode: undefined,
      add: vi.fn(),
      clear: vi.fn(),
      serialize: vi.fn(),
      configure: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      runStep: vi.fn(),
      findNodeByTitle: vi.fn(),
      findNodesByTitle: vi.fn(),
      findNodesByType: vi.fn(),
      findNodeById: vi.fn(),
      getNodeById: vi.fn(),
      setDirtyCanvas: vi.fn(),
      sendActionToCanvas: vi.fn(),
      extra: {}
    } as Partial<typeof app.canvas.subgraph> as typeof app.canvas.subgraph
  }

  const mockSubgraph = createMockSubgraph()!

  beforeEach(() => {
    mockWorkflowStore = useWorkflowStore()
    mockWorkflowStore.activeWorkflow = fromPartial<
      NonNullable<typeof mockWorkflowStore.activeWorkflow>
    >({ changeTracker: mockChangeTracker })
    useCanvasStore().canvas = app.canvas
    mockDistributionState.isCloud = false
    mockBillingState.canAccessSubscriptionFeatures = true
    mockBillingState.subscriptionTier = null
    mockBillingState.hasFunds = false
    mockBillingState.subscriptionState = null
    mockBillingState.initialized = true
    mockBillingState.routing = 'workspace'
    mockBillingState.onInitialize = null
    vi.mocked(app.refreshComboInNodes).mockResolvedValue(true)
    vi.mocked(useModelStore().refresh).mockResolvedValue(true)
    vi.mocked(useMissingModelStore().refreshMissingModels).mockResolvedValue(
      undefined
    )

    app.canvas.subgraph = undefined

    useSettingStore().settingValues['Comfy.ConfirmClear'] = false

    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true))
  })

  describe('ClearWorkflow command', () => {
    it('should clear main graph when not in subgraph', async () => {
      const commands = useCoreCommands()
      const clearCommand = commands.find(
        (cmd) => cmd.id === 'Comfy.ClearWorkflow'
      )!

      await clearCommand.function()

      expect(app.clean).toHaveBeenCalled()
      expect(app.rootGraph.clear).toHaveBeenCalled()
      expect(api.dispatchCustomEvent).toHaveBeenCalledWith('graphCleared')
    })

    it('should preserve input/output nodes when clearing subgraph', async () => {
      app.canvas.subgraph = mockSubgraph

      const commands = useCoreCommands()
      const clearCommand = commands.find(
        (cmd) => cmd.id === 'Comfy.ClearWorkflow'
      )!

      await clearCommand.function()

      expect(app.clean).not.toHaveBeenCalled()
      expect(app.rootGraph.clear).not.toHaveBeenCalled()

      const subgraph = app.canvas.subgraph
      expect(subgraph.remove).toHaveBeenCalledTimes(2)
      expect(subgraph.remove).toHaveBeenCalledWith(subgraph.nodes[2])
      expect(subgraph.remove).toHaveBeenCalledWith(subgraph.nodes[3])
      expect(subgraph.remove).not.toHaveBeenCalledWith(subgraph.nodes[0])
      expect(subgraph.remove).not.toHaveBeenCalledWith(subgraph.nodes[1])

      expect(api.dispatchCustomEvent).toHaveBeenCalledWith('graphCleared')
    })

    it('should respect confirmation setting', async () => {
      useSettingStore().settingValues['Comfy.ConfirmClear'] = true

      vi.stubGlobal('confirm', vi.fn().mockReturnValue(false))

      const commands = useCoreCommands()
      const clearCommand = commands.find(
        (cmd) => cmd.id === 'Comfy.ClearWorkflow'
      )!

      await clearCommand.function()

      expect(app.clean).not.toHaveBeenCalled()
      expect(app.rootGraph.clear).not.toHaveBeenCalled()
      expect(api.dispatchCustomEvent).not.toHaveBeenCalled()
    })
  })

  describe('PasteFromClipboardWithConnect command', () => {
    // An unresolved key renders as its own path, and this one reads as valid
    // English, so asserting the shipped string would pass either way. Only a
    // value the catalog alone can supply separates a lookup from an echo.
    it('resolves its label against the catalog rather than echoing a key', () => {
      const menuLabels = 'menuLabels'
      const key = 'Paste with Connect'
      const messages =
        i18n.global.getLocaleMessage<Record<string, Record<string, string>>>(
          'en'
        )
      const original = messages[menuLabels][key]
      const previousLocale = i18n.global.locale.value

      try {
        i18n.global.locale.value = 'en'
        i18n.global.mergeLocaleMessage('en', {
          [menuLabels]: { [key]: 'Sentinel paste label' }
        })

        const command = useCoreCommands().find(
          (cmd) => cmd.id === 'Comfy.Canvas.PasteFromClipboardWithConnect'
        )!

        const label =
          typeof command.label === 'function' ? command.label() : command.label

        expect(label).toBe('Sentinel paste label')
      } finally {
        i18n.global.mergeLocaleMessage('en', {
          [menuLabels]: { [key]: original }
        })
        i18n.global.locale.value = previousLocale
      }
    })
  })

  describe('Replay Onboarding command', () => {
    function findCommand() {
      const command = useCoreCommands().find(
        (cmd) => cmd.id === 'Comfy.Onboarding.Replay'
      )
      if (!command) throw new Error('Missing Comfy.Onboarding.Replay command')
      return command
    }

    beforeEach(() => {
      vi.stubGlobal('location', { assign: vi.fn(), reload: vi.fn() })
      vi.mocked(useDialogService().confirm).mockResolvedValue(true)
      vi.mocked(resetOnboardingState).mockResolvedValue({ status: 'ready' })
      useSettingStore().settingValues['Comfy.DevMode'] = true
    })

    it('does nothing outside developer mode', async () => {
      useSettingStore().settingValues['Comfy.DevMode'] = false

      await findCommand().function()

      expect(useDialogService().confirm).not.toHaveBeenCalled()
      expect(resetOnboardingState).not.toHaveBeenCalled()
    })

    it('does nothing when confirmation is declined', async () => {
      vi.mocked(useDialogService().confirm).mockResolvedValue(false)

      await findCommand().function()

      expect(resetOnboardingState).not.toHaveBeenCalled()
      expect(location.reload).not.toHaveBeenCalled()
    })

    it('reports reset failures without navigating', async () => {
      vi.mocked(resetOnboardingState).mockResolvedValue({
        status: 'failed',
        cause: 'failed'
      })

      await findCommand().function()

      expect(useToast().error).toHaveBeenCalled()
      expect(location.assign).not.toHaveBeenCalled()
      expect(location.reload).not.toHaveBeenCalled()
    })

    it('navigates to the cloud root after resetting', async () => {
      mockDistributionState.isCloud = true

      await findCommand().function()

      expect(location.assign).toHaveBeenCalledWith('/')
      expect(location.reload).not.toHaveBeenCalled()
    })

    it('reloads the current page off cloud', async () => {
      await findCommand().function()

      expect(location.reload).toHaveBeenCalledOnce()
      expect(location.assign).not.toHaveBeenCalled()
    })

    it('deduplicates concurrent executions', async () => {
      let finishReset: (() => void) | undefined
      vi.mocked(resetOnboardingState).mockReturnValue(
        new Promise((resolve) => {
          finishReset = () => resolve({ status: 'ready' })
        })
      )
      const command = findCommand()

      const first = command.function()
      const second = command.function()
      await vi.waitFor(() =>
        expect(resetOnboardingState).toHaveBeenCalledOnce()
      )
      finishReset?.()
      await Promise.all([first, second])

      expect(useDialogService().confirm).toHaveBeenCalledOnce()
      expect(location.reload).toHaveBeenCalledOnce()
    })

    it('allows another execution after an earlier one is declined', async () => {
      vi.mocked(useDialogService().confirm)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true)
      const command = findCommand()

      await command.function()
      await command.function()

      expect(useDialogService().confirm).toHaveBeenCalledTimes(2)
      expect(resetOnboardingState).toHaveBeenCalledOnce()
      expect(location.reload).toHaveBeenCalledOnce()
    })
  })

  it.for([
    { readOnly: true, titles: ['Source', 'Set', 'Get', 'Target'] },
    { readOnly: false, titles: ['Source', 'Target'] }
  ])(
    'Set/Get conversion with readOnly=$readOnly leaves $titles',
    async ({ readOnly, titles }) => {
      const previousCanvas = app.canvas
      const graph = new LGraph()
      const canvas = createCanvas(graph)
      app.canvas = canvas
      onTestFinished(() => {
        app.canvas = previousCanvas
        canvas.unbindEvents()
        canvas.canvas.remove()
      })
      const source = createTestNode(graph, [], ['CLIP'], 'Source')
      const setter = createTestNode(graph, ['*'], ['*'], 'Set')
      setter.type = 'SetNode'
      setter.addWidget('text', 'Constant', 'clip', () => {})
      const getter = createTestNode(graph, [], ['*'], 'Get')
      getter.type = 'GetNode'
      getter.addWidget('text', 'Constant', 'clip', () => {})
      const target = createTestNode(graph, ['CLIP'], [], 'Target')
      source.connect(0, setter, 0)
      getter.connect(0, target, 0)
      canvas.state.readOnly = readOnly
      const commands = useCommandStore()
      commands.registerCommands(useCoreCommands())

      await commands.execute('Comfy.Canvas.ConvertSetGetNodesToNamedLinks')

      expect(graph.nodes.map(({ title }) => title)).toEqual(titles)
    }
  )

  describe('Canvas clipboard commands', () => {
    function findCommand(id: string) {
      return useCoreCommands().find((cmd) => cmd.id === id)!
    }

    beforeEach(() => {
      app.canvas.selectedItems = new Set()
      app.canvas.selectOnly = false
    })

    function useClipboardCanvas() {
      const previousCanvas = app.canvas
      const graph = new LGraph()
      const canvas = createCanvas(graph)
      app.canvas = canvas
      onTestFinished(() => {
        app.canvas = previousCanvas
        canvas.unbindEvents()
        canvas.canvas.remove()
        localStorage.removeItem(CANVAS_CLIPBOARD_KEY)
      })
      return { graph, canvas }
    }

    it('caches the selected nodes without unselected nodes', async () => {
      const { graph, canvas } = useClipboardCanvas()
      const node = createTestNode(graph, [], [], 'Copied node')
      createTestNode(graph, [], [], 'Unselected node')
      canvas.selectItems([node])

      await findCommand('Comfy.Canvas.CopySelected').function()

      const payload = zClipboardItems.parse(
        JSON.parse(localStorage.getItem(CANVAS_CLIPBOARD_KEY) ?? 'null')
      )
      expect(payload.nodes).toEqual([
        expect.objectContaining({ title: 'Copied node', type: node.type })
      ])
    })

    it('reports when the selected nodes cannot be copied to storage', async () => {
      const { graph, canvas } = useClipboardCanvas()
      canvas.selectItems([createTestNode(graph, [], [], 'Refused copy')])
      const storage = vi
        .spyOn(localStorage, 'setItem')
        .mockImplementation(() => {
          throw new DOMException('Storage unavailable', 'QuotaExceededError')
        })
      onTestFinished(() => storage.mockRestore())

      await findCommand('Comfy.Canvas.CopySelected').function()

      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({
          kind: 'error',
          description: 'Failed to copy to clipboard'
        })
      )
    })

    it('preserves the cached clipboard when no items are selected', async () => {
      useClipboardCanvas()
      localStorage.setItem(CANVAS_CLIPBOARD_KEY, 'previous clipboard')

      await findCommand('Comfy.Canvas.CopySelected').function()

      expect(localStorage.getItem(CANVAS_CLIPBOARD_KEY)).toBe(
        'previous clipboard'
      )
    })

    it('inserts cached nodes into the graph', async () => {
      const { graph } = useClipboardCanvas()
      const node = createTestNode(graph, [], [], 'Pasted node')
      localStorage.setItem(
        CANVAS_CLIPBOARD_KEY,
        JSON.stringify({ nodes: [node.serialize()] })
      )
      graph.remove(node)

      await findCommand('Comfy.Canvas.PasteFromClipboard').function()

      expect(graph.nodes).toEqual([
        expect.objectContaining({ title: 'Pasted node', type: node.type })
      ])
      expect([...app.canvas.selectedItems]).toEqual(graph.nodes)
    })

    it('reconnects the pasted target to its original source with Paste with Connect', async () => {
      const { graph, canvas } = useClipboardCanvas()
      const source = createTestNode(graph, [], ['MODEL'], 'Source')
      const target = createTestNode(graph, ['MODEL'], [], 'Target')
      source.connect(0, target, 0)
      canvas.selectItems([target])
      await findCommand('Comfy.Canvas.CopySelected').function()

      await findCommand('Comfy.Canvas.PasteFromClipboardWithConnect').function()

      const pasted = graph.nodes.find(
        (node) => node !== source && node !== target
      )
      assert.exists(pasted)
      const link = pasted.inputs[0].link
      assert.exists(link)
      expect(graph.links.get(link)).toMatchObject({
        origin_id: source.id,
        target_id: pasted.id
      })
    })

    it('should select all items', async () => {
      await findCommand('Comfy.Canvas.SelectAll').function()

      expect(app.canvas.selectItems).toHaveBeenCalledWith()
    })

    it('should delete selected items outside selection-only mode', async () => {
      app.canvas.selectedItems = new Set([
        {}
      ]) as typeof app.canvas.selectedItems

      await findCommand('Comfy.Canvas.DeleteSelectedItems').function()

      expect(app.canvas.deleteSelected).toHaveBeenCalledOnce()
      expect(app.canvas.setDirty).toHaveBeenCalledWith(true, true)
    })

    it('should delete selected links when no items are selected', async () => {
      const graph = new LGraph()
      const source = createTestNode(graph, [], ['number'])
      const target = createTestNode(graph, ['number'])
      const link = source.connect(0, target, 0)
      if (!link) throw new Error('connect failed')
      const previousGraph = app.canvas.graph
      Object.assign(app.canvas, {
        graph,
        selectedItems: new Set(),
        emitBeforeChange: vi.fn(),
        emitAfterChange: vi.fn()
      })
      useLinkSelectionStore().select({
        links: [link],
        marquee: { x: 0, y: 0, width: 10, height: 10 },
        anchorX: 0
      })

      try {
        await findCommand('Comfy.Canvas.DeleteSelectedItems').function()

        expect(graph.getLink(link.id)).toBeUndefined()
        expect(app.canvas.deleteSelected).not.toHaveBeenCalled()
      } finally {
        app.canvas.graph = previousGraph
      }
    })

    it('should preserve selected items in selection-only mode', async () => {
      const selectedItem = {}
      app.canvas.selectedItems = new Set([
        selectedItem
      ]) as typeof app.canvas.selectedItems
      useCommandStore().setInteractionMode({ isSelectOnly: () => true })
      useCommandStore().registerCommands(useCoreCommands())

      await useCommandStore().execute('Comfy.Canvas.DeleteSelectedItems')

      expect(app.canvas.deleteSelected).not.toHaveBeenCalled()
      expect(app.canvas.setDirty).not.toHaveBeenCalled()
      expect([...app.canvas.selectedItems]).toEqual([selectedItem])
    })
  })

  describe('Hide/Show Links on Selected Nodes', () => {
    it('hides the links of the nodes inside a selected group', async () => {
      const graph = new LGraph()
      const source = createTestNode(graph, [], ['number'])
      const target = createTestNode(graph, ['number'])
      const link = source.connect(0, target, 0)
      if (!link) throw new Error('connect failed')
      const group = new LGraphGroup()
      graph.add(group)
      group.resizeTo([source, target])
      group.recomputeInsideNodes()
      const previousCanvas = pick(app.canvas, [
        'graph',
        'selectedItems',
        'emitBeforeChange',
        'emitAfterChange'
      ])
      Object.assign(app.canvas, {
        graph,
        selectedItems: new Set([group]),
        emitBeforeChange: vi.fn(),
        emitAfterChange: vi.fn()
      })

      try {
        await useCoreCommands()
          .find((cmd) => cmd.id === 'Comfy.Canvas.ToggleSelectedNodes.Links')!
          .function()

        expect(
          useLinkPresentationStore().getPresentation(
            graphScopeOf(graph),
            link.id
          )?.hidden
        ).toBe(true)
      } finally {
        Object.assign(app.canvas, previousCanvas)
      }
    })
  })

  describe('Subgraph metadata commands', () => {
    beforeEach(() => {
      mockSubgraph.extra = {}
    })

    describe('SetDescription command', () => {
      it('should do nothing when not in subgraph', async () => {
        app.canvas.subgraph = undefined

        const commands = useCoreCommands()
        const setDescCommand = commands.find(
          (cmd) => cmd.id === 'Comfy.Subgraph.SetDescription'
        )!

        await setDescCommand.function()

        expect(useDialogService().prompt).not.toHaveBeenCalled()
      })

      it('should set description on subgraph.extra', async () => {
        app.canvas.subgraph = mockSubgraph
        vi.mocked(useDialogService().prompt).mockResolvedValue(
          'Test description'
        )

        const commands = useCoreCommands()
        const setDescCommand = commands.find(
          (cmd) => cmd.id === 'Comfy.Subgraph.SetDescription'
        )!

        await setDescCommand.function()

        expect(useDialogService().prompt).toHaveBeenCalled()
        expect(mockSubgraph.extra.BlueprintDescription).toBe('Test description')
        expect(mockChangeTracker.captureCanvasState).toHaveBeenCalled()
      })

      it('should not set description when user cancels', async () => {
        app.canvas.subgraph = mockSubgraph
        vi.mocked(useDialogService().prompt).mockResolvedValue(null)

        const commands = useCoreCommands()
        const setDescCommand = commands.find(
          (cmd) => cmd.id === 'Comfy.Subgraph.SetDescription'
        )!

        await setDescCommand.function()

        expect(mockSubgraph.extra.BlueprintDescription).toBeUndefined()
        expect(mockChangeTracker.captureCanvasState).not.toHaveBeenCalled()
      })
    })

    describe('SetSearchAliases command', () => {
      it('should do nothing when not in subgraph', async () => {
        app.canvas.subgraph = undefined

        const commands = useCoreCommands()
        const setAliasesCommand = commands.find(
          (cmd) => cmd.id === 'Comfy.Subgraph.SetSearchAliases'
        )!

        await setAliasesCommand.function()

        expect(useDialogService().prompt).not.toHaveBeenCalled()
      })

      it('should set search aliases on subgraph.extra', async () => {
        app.canvas.subgraph = mockSubgraph
        vi.mocked(useDialogService().prompt).mockResolvedValue(
          'alias1, alias2, alias3'
        )

        const commands = useCoreCommands()
        const setAliasesCommand = commands.find(
          (cmd) => cmd.id === 'Comfy.Subgraph.SetSearchAliases'
        )!

        await setAliasesCommand.function()

        expect(useDialogService().prompt).toHaveBeenCalled()
        expect(mockSubgraph.extra.BlueprintSearchAliases).toEqual([
          'alias1',
          'alias2',
          'alias3'
        ])
        expect(mockChangeTracker.captureCanvasState).toHaveBeenCalled()
      })

      it('should trim whitespace and filter empty strings', async () => {
        app.canvas.subgraph = mockSubgraph
        vi.mocked(useDialogService().prompt).mockResolvedValue(
          '  alias1  ,  , alias2 ,  '
        )

        const commands = useCoreCommands()
        const setAliasesCommand = commands.find(
          (cmd) => cmd.id === 'Comfy.Subgraph.SetSearchAliases'
        )!

        await setAliasesCommand.function()

        expect(mockSubgraph.extra.BlueprintSearchAliases).toEqual([
          'alias1',
          'alias2'
        ])
      })

      it('should set undefined when empty input', async () => {
        app.canvas.subgraph = mockSubgraph
        vi.mocked(useDialogService().prompt).mockResolvedValue('')

        const commands = useCoreCommands()
        const setAliasesCommand = commands.find(
          (cmd) => cmd.id === 'Comfy.Subgraph.SetSearchAliases'
        )!

        await setAliasesCommand.function()

        expect(mockSubgraph.extra.BlueprintSearchAliases).toBeUndefined()
      })

      it('should not set aliases when user cancels', async () => {
        app.canvas.subgraph = mockSubgraph
        vi.mocked(useDialogService().prompt).mockResolvedValue(null)

        const commands = useCoreCommands()
        const setAliasesCommand = commands.find(
          (cmd) => cmd.id === 'Comfy.Subgraph.SetSearchAliases'
        )!

        await setAliasesCommand.function()

        expect(mockSubgraph.extra.BlueprintSearchAliases).toBeUndefined()
        expect(mockChangeTracker.captureCanvasState).not.toHaveBeenCalled()
      })
    })
  })

  describe('Canvas view commands', () => {
    const findCmd = (id: string) =>
      useCoreCommands().find((cmd) => cmd.id === id)!

    it('Comfy.Canvas.ResetView delegates to litegraphService.resetView', async () => {
      await findCmd('Comfy.Canvas.ResetView').function()

      expect(useLitegraphService().resetView).toHaveBeenCalled()
    })

    it('Comfy.Canvas.ZoomIn scales the canvas up by 1.1× and marks it dirty', async () => {
      app.canvas.ds.scale = 1
      await findCmd('Comfy.Canvas.ZoomIn').function()

      expect(app.canvas.ds.changeScale).toHaveBeenCalledWith(
        1.1,
        expect.any(Array)
      )
      expect(app.canvas.setDirty).toHaveBeenCalledWith(true, true)
    })

    it('Comfy.Canvas.ZoomOut scales the canvas down by 1/1.1× and marks it dirty', async () => {
      app.canvas.ds.scale = 1
      await findCmd('Comfy.Canvas.ZoomOut').function()

      expect(app.canvas.ds.changeScale).toHaveBeenCalledWith(
        1 / 1.1,
        expect.any(Array)
      )
      expect(app.canvas.setDirty).toHaveBeenCalledWith(true, true)
    })

    it.for([
      { id: 'Comfy.Canvas.Lock', from: false, to: true },
      { id: 'Comfy.Canvas.Unlock', from: true, to: false },
      { id: 'Comfy.Canvas.ToggleLock', from: false, to: true },
      { id: 'Comfy.Canvas.ToggleLock', from: true, to: false }
    ] as const)(
      '$id changes read-only state from $from to $to',
      async ({ id, from, to }) => {
        app.canvas.read_only = from

        await findCmd(id).function()

        expect(app.canvas.read_only).toBe(to)
      }
    )
  })

  describe('Workflow lifecycle commands', () => {
    const findCmd = (id: string) =>
      useCoreCommands().find((cmd) => cmd.id === id)!

    it('Comfy.OpenClipspace delegates to app.openClipspace', async () => {
      await findCmd('Comfy.OpenClipspace').function()

      expect(app.openClipspace).toHaveBeenCalled()
    })

    it('Comfy.NewBlankWorkflow creates the tab as a user activation', async () => {
      Object.assign(app.rootGraph, { _nodes: [] })

      await findCmd('Comfy.NewBlankWorkflow').function()

      expect(useWorkflowService().loadBlankWorkflow).toHaveBeenCalledWith({
        initiator: 'user'
      })
    })

    it('Comfy.NewBlankWorkflow opens the new tab on the start screen', async () => {
      Object.assign(app.rootGraph, { _nodes: [] })
      const tab = fromPartial<LoadedComfyWorkflow>({
        path: 'workflows/Unsaved Workflow.json'
      })
      vi.mocked(useWorkflowService().loadBlankWorkflow).mockResolvedValueOnce(
        tab
      )

      await findCmd('Comfy.NewBlankWorkflow').function()

      expect(useNewTabStartStore().offer).toHaveBeenCalledWith(tab)
    })

    it.for([
      { metadata: undefined, embedWorkflow: true },
      { metadata: { embedWorkflow: false }, embedWorkflow: false },
      { metadata: { embedWorkflow: null }, embedWorkflow: true },
      { metadata: { embedWorkflow: 0 }, embedWorkflow: true },
      { metadata: { embedWorkflow: '' }, embedWorkflow: true }
    ])(
      'Comfy.ExportWorkflowImage passes embedWorkflow=$embedWorkflow for metadata $metadata',
      async ({ metadata, embedWorkflow }) => {
        await findCmd('Comfy.ExportWorkflowImage').function(metadata)

        expect(useWorkflowService().exportWorkflowImage).toHaveBeenCalledWith({
          filename: 'workflow',
          renderImage: expect.any(Function),
          embedWorkflow
        })
      }
    )

    it('Comfy.LoadDefaultWorkflow loads the default tab as a user activation', async () => {
      Object.assign(app.rootGraph, { _nodes: [] })

      await findCmd('Comfy.LoadDefaultWorkflow').function()

      expect(useWorkflowService().loadDefaultWorkflow).toHaveBeenCalledWith({
        initiator: 'user'
      })
    })

    it('Comfy.DuplicateWorkflow duplicates the active tab as a user activation', async () => {
      const active = fromPartial<LoadedComfyWorkflow>({
        path: 'workflows/active.json'
      })
      mockWorkflowStore.activeWorkflow = active

      await findCmd('Comfy.DuplicateWorkflow').function()

      expect(useWorkflowService().duplicateWorkflow).toHaveBeenCalledWith(
        active,
        { initiator: 'user' }
      )
    })

    it('Comfy.RefreshNodeDefinitions rescans missing models after refreshing combos', async () => {
      const order: string[] = []
      let resolveComboRefresh: () => void = () => {}
      vi.mocked(app.refreshComboInNodes).mockImplementation(async () => {
        order.push('combo:start')
        await new Promise<void>((resolve) => {
          resolveComboRefresh = resolve
        })
        order.push('combo:end')
        return true
      })
      vi.mocked(useModelStore().refresh).mockImplementation(async () => {
        order.push('models')
        return true
      })
      vi.mocked(useMissingModelStore().refreshMissingModels).mockImplementation(
        async () => {
          order.push('missing')
        }
      )

      const commandPromise = findCmd('Comfy.RefreshNodeDefinitions').function()

      expect(useMissingModelStore().refreshMissingModels).not.toHaveBeenCalled()
      resolveComboRefresh()
      await commandPromise

      expect(app.refreshComboInNodes).toHaveBeenCalled()
      expect(useModelStore().refresh).toHaveBeenCalled()
      expect(useMissingModelStore().refreshMissingModels).toHaveBeenCalledWith({
        reloadDefs: false
      })
      expect(order.indexOf('missing')).toBeGreaterThan(
        order.indexOf('combo:end')
      )
    })

    it('Comfy.RefreshNodeDefinitions skips the rescan when combo refresh fails', async () => {
      vi.mocked(app.refreshComboInNodes).mockRejectedValue(new Error('boom'))

      await expect(
        findCmd('Comfy.RefreshNodeDefinitions').function()
      ).rejects.toThrow('boom')
      expect(useMissingModelStore().refreshMissingModels).not.toHaveBeenCalled()
    })

    it('Comfy.RefreshNodeDefinitions skips missing model refresh on cloud', async () => {
      mockDistributionState.isCloud = true

      await findCmd('Comfy.RefreshNodeDefinitions').function()

      expect(app.refreshComboInNodes).toHaveBeenCalled()
      expect(useModelStore().refresh).toHaveBeenCalled()
      expect(useMissingModelStore().refreshMissingModels).not.toHaveBeenCalled()
    })
  })

  it.for([false, true])(
    'reports the pending-clear outcome without a false success: %s',
    async (cleared) => {
      vi.mocked(api.clearItems).mockResolvedValue(cleared)
      const commandStore = useCommandStore()
      commandStore.registerCommands(useCoreCommands())

      await commandStore.execute('Comfy.ClearPendingTasks')

      expect(useToast().info).toHaveBeenCalledTimes(cleared ? 1 : 0)
      expect(useToast().error).toHaveBeenCalledTimes(cleared ? 0 : 1)
    }
  )

  describe('Queue commands deployment gate', () => {
    const findCmd = (id: string) =>
      useCoreCommands().find((cmd) => cmd.id === id)!

    async function pickDeploymentWithStatus(
      status: WorkspaceDeployment['status']
    ) {
      mockDistributionState.isCloud = true
      Object.assign(useTeamWorkspaceStore(), { workspaceId: 'ws-1' })
      vi.spyOn(workspaceApi, 'getReleaseUnsupportedPacks').mockResolvedValue({
        release_id: 'r-1',
        packs: []
      })
      vi.spyOn(workspaceApi, 'listDeployments').mockResolvedValue({
        builds_visible: true,
        pick_required: false,
        picked_deployment_id: 'dep-1',
        items: [
          {
            deployment_id: 'dep-1',
            release_id: 'r-1',
            status,
            can_start: status !== 'ready',
            created_at: '2026-10-01T00:00:00Z'
          }
        ]
      })
      await useDeploymentPickStore().load()
      useDeploymentPickStore().switcherMounts = 1
    }

    it.for([
      'Comfy.QueuePrompt',
      'Comfy.QueuePromptFront',
      'Comfy.QueueSelectedOutputNodes'
    ])(
      '%s asks for the Run on menu instead of queueing when the picked deployment is stopped',
      async (id) => {
        await pickDeploymentWithStatus('stopped')
        const asksBefore = useDeploymentPickStore().switcherOpenAsks

        await findCmd(id).function()

        expect(useDeploymentPickStore().switcherOpenAsks).toBe(asksBefore + 1)
        expect(app.queuePrompt).not.toHaveBeenCalled()
        expect(useToast().error).not.toHaveBeenCalled()
      }
    )

    function listingAnswersOnRequest(status: WorkspaceDeployment['status']) {
      let resolve: () => void = () => {}
      const promise = new Promise<void>((done) => {
        resolve = done
      })
      vi.spyOn(workspaceApi, 'listDeployments').mockImplementation(async () => {
        await promise
        return {
          builds_visible: true,
          pick_required: false,
          picked_deployment_id: 'dep-1',
          items: [
            {
              deployment_id: 'dep-1',
              release_id: 'r-1',
              status,
              can_start: status !== 'ready',
              created_at: '2026-10-01T00:00:00Z'
            }
          ]
        }
      })
      return () => resolve()
    }

    it('Comfy.QueuePrompt queues the original Run once a fresh listing says the deployment is ready', async () => {
      await pickDeploymentWithStatus('stopped')
      const answerReady = listingAnswersOnRequest('ready')

      const run = findCmd('Comfy.QueuePrompt').function()
      answerReady()
      await run

      expect(app.queuePrompt).toHaveBeenCalledExactlyOnceWith(
        0,
        1,
        expect.anything()
      )
    })

    const freshStatuses = [
      { status: 'ready' },
      { status: 'stopped' }
    ] satisfies { status: WorkspaceDeployment['status'] }[]

    it.for(freshStatuses)(
      'Comfy.QueuePrompt queues nothing and opens no menu when the workflow changes while a fresh listing that says $status is read',
      async ({ status }) => {
        await pickDeploymentWithStatus('stopped')
        const answer = listingAnswersOnRequest(status)
        const asksBefore = useDeploymentPickStore().switcherOpenAsks

        const run = findCmd('Comfy.QueuePrompt').function()
        mockWorkflowStore.activeWorkflow = fromPartial<
          NonNullable<typeof mockWorkflowStore.activeWorkflow>
        >({ changeTracker: mockChangeTracker })
        answer()
        await run

        expect(app.queuePrompt).not.toHaveBeenCalled()
        expect(useDeploymentPickStore().switcherOpenAsks).toBe(asksBefore)
      }
    )

    it.for(freshStatuses)(
      'Comfy.QueueSelectedOutputNodes queues nothing and opens no menu when the selection changes while a fresh listing that says $status is read',
      async ({ status }) => {
        await pickDeploymentWithStatus('stopped')
        const answer = listingAnswersOnRequest(status)
        const asksBefore = useDeploymentPickStore().switcherOpenAsks
        app.canvas.selectedItems = new Set([new LGraphNode('A')])
        onTestFinished(() => {
          app.canvas.selectedItems = new Set()
        })

        const run = findCmd('Comfy.QueueSelectedOutputNodes').function()
        app.canvas.selectedItems = new Set([new LGraphNode('B')])
        answer()
        await run

        expect(app.queuePrompt).not.toHaveBeenCalled()
        expect(useToast().error).not.toHaveBeenCalled()
        expect(useDeploymentPickStore().switcherOpenAsks).toBe(asksBefore)
      }
    )

    it.for(freshStatuses)(
      'Comfy.QueuePrompt queues nothing and opens no menu when node picking starts while a fresh listing that says $status is read',
      async ({ status }) => {
        await pickDeploymentWithStatus('stopped')
        const answer = listingAnswersOnRequest(status)
        const asksBefore = useDeploymentPickStore().switcherOpenAsks

        const run = findCmd('Comfy.QueuePrompt').function()
        useCanvasStore().isPickingNodes = true
        answer()
        await run

        expect(app.queuePrompt).not.toHaveBeenCalled()
        expect(useDeploymentPickStore().switcherOpenAsks).toBe(asksBefore)
      }
    )

    it.for(freshStatuses)(
      'Comfy.QueuePrompt queues only the Run made during node picking when picking starts and ends while a fresh listing that says $status is read',
      async ({ status }) => {
        await pickDeploymentWithStatus('stopped')
        const answer = listingAnswersOnRequest(status)
        const asksBefore = useDeploymentPickStore().switcherOpenAsks

        const deferredRun = findCmd('Comfy.QueuePrompt').function()
        useCanvasStore().isPickingNodes = true
        await findCmd('Comfy.QueuePrompt').function()
        useCanvasStore().isPickingNodes = false
        answer()
        await deferredRun

        expect(app.queuePrompt).toHaveBeenCalledOnce()
        expect(useDeploymentPickStore().switcherOpenAsks).toBe(asksBefore)
      }
    )

    it('Comfy.QueuePrompt queues while node picking hides the Run on menu', async () => {
      await pickDeploymentWithStatus('stopped')
      useCanvasStore().isPickingNodes = true
      const asksBefore = useDeploymentPickStore().switcherOpenAsks

      await findCmd('Comfy.QueuePrompt').function()

      expect(app.queuePrompt).toHaveBeenCalledWith(0, 1, expect.anything())
      expect(useDeploymentPickStore().switcherOpenAsks).toBe(asksBefore)
    })

    it('Comfy.QueuePrompt queues when the picked deployment is ready', async () => {
      await pickDeploymentWithStatus('ready')
      const asksBefore = useDeploymentPickStore().switcherOpenAsks

      await findCmd('Comfy.QueuePrompt').function()

      expect(app.queuePrompt).toHaveBeenCalledWith(0, 1, expect.anything())
      expect(useDeploymentPickStore().switcherOpenAsks).toBe(asksBefore)
    })
  })

  describe('Queue commands subscription gate', () => {
    const findCmd = (id: string) =>
      useCoreCommands().find((cmd) => cmd.id === id)!

    it.for([
      ['Comfy.QueuePrompt', 0],
      ['Comfy.QueuePromptFront', -1]
    ] as const)(
      '%s preserves batch count and trigger attribution through the central command registry',
      async ([id, number]) => {
        useQueueSettingsStore().batchCount = 3
        const metadata = { trigger_source: 'keybinding' }

        await findCmd(id).function(metadata)

        expect(app.queuePrompt).toHaveBeenCalledExactlyOnceWith(number, 3, {
          intent: metadata
        })
        expect(useTelemetry()?.trackWorkflowExecution).toHaveBeenCalledOnce()
      }
    )

    it.for([
      ['Comfy.QueuePrompt', 0],
      ['Comfy.QueuePromptFront', -1]
    ] as const)(
      '%s queues on Local without subscription features',
      async ([id, num]) => {
        mockBillingState.canAccessSubscriptionFeatures = false

        await findCmd(id).function()

        expect(app.queuePrompt).toHaveBeenCalledWith(num, 1, expect.anything())
        expect(
          useSubscriptionPaywall().showSubscriptionDialog
        ).not.toHaveBeenCalled()
      }
    )

    it('Comfy.QueueSelectedOutputNodes passes the gate on Local without subscription features', async () => {
      mockBillingState.canAccessSubscriptionFeatures = false

      await findCmd('Comfy.QueueSelectedOutputNodes').function()

      expect(
        useSubscriptionPaywall().showSubscriptionDialog
      ).not.toHaveBeenCalled()
      expect(useToast().error).toHaveBeenCalled()
    })

    it.for([
      'Comfy.QueuePrompt',
      'Comfy.QueuePromptFront',
      'Comfy.QueueSelectedOutputNodes'
    ] as const)(
      '%s shows the subscription dialog on Cloud without an active subscription',
      async (id) => {
        mockDistributionState.isCloud = true
        mockBillingState.canAccessSubscriptionFeatures = false

        await findCmd(id).function()

        expect(app.queuePrompt).not.toHaveBeenCalled()
        expect(
          useSubscriptionPaywall().showSubscriptionDialog
        ).toHaveBeenCalledWith({
          reason: 'subscribe_to_run'
        })
      }
    )

    it('explains locked credits when an inactive Cloud account holds funds', async () => {
      mockDistributionState.isCloud = true
      mockBillingState.canAccessSubscriptionFeatures = false
      mockBillingState.hasFunds = true
      mockBillingState.subscriptionState = 'ended'

      await findCmd('Comfy.QueuePrompt').function()

      expect(app.queuePrompt).not.toHaveBeenCalled()
      expect(
        useSubscriptionPaywall().showSubscriptionDialog
      ).toHaveBeenCalledWith({
        reason: 'subscribe_to_run',
        creditsLocked: true
      })
    })

    it.for(['ENTERPRISE', 'GALACTIC'] as const)(
      'explains the block instead of a subscribe dialog on a sales-managed %s plan',
      async (tier) => {
        mockDistributionState.isCloud = true
        mockBillingState.canAccessSubscriptionFeatures = false
        mockBillingState.subscriptionTier = tier

        await findCmd('Comfy.QueuePrompt').function()

        expect(app.queuePrompt).not.toHaveBeenCalled()
        expect(
          useSubscriptionPaywall().showSubscriptionDialog
        ).not.toHaveBeenCalled()
        expect(useToast().warning).toHaveBeenCalled()
      }
    )

    it.for([
      ['Comfy.QueuePrompt', 0],
      ['Comfy.QueuePromptFront', -1]
    ] as const)(
      '%s preserves the button click time through billing initialization',
      async ([id, number]) => {
        mockDistributionState.isCloud = true
        mockBillingState.initialized = false
        mockBillingState.routing = 'unknown'
        const now = vi.spyOn(performance, 'now').mockReturnValue(25)
        onTestFinished(() => now.mockRestore())
        mockBillingState.onInitialize = () => {
          now.mockReturnValue(125)
          mockBillingState.routing = 'workspace'
          mockBillingState.initialized = true
          mockBillingState.canAccessSubscriptionFeatures = true
        }
        const metadata = { trigger_source: 'button' }

        await findCmd(id).function(metadata)

        expect(app.queuePrompt).toHaveBeenCalledExactlyOnceWith(number, 1, {
          intent: metadata,
          runImageClickedAt: 25
        })
      }
    )

    it.for(['Comfy.QueuePrompt', 'Comfy.QueuePromptFront'])(
      '%s does not queue or track a button Run without project queue permission',
      async (id) => {
        const permissions = projectPermissions.useProjectPermissions()
        const can = vi.fn().mockReturnValue(false)
        vi.spyOn(projectPermissions, 'useProjectPermissions').mockReturnValue({
          ...permissions,
          can
        })

        await findCmd(id).function({ trigger_source: 'button' })

        expect(can).toHaveBeenCalledWith('project.queue', 'write_own')
        expect(app.queuePrompt).not.toHaveBeenCalled()
        expect(useTelemetry()?.trackWorkflowExecution).not.toHaveBeenCalled()
      }
    )

    it('Comfy.QueuePrompt waits for billing to load on Cloud instead of denying a subscribed user', async () => {
      mockDistributionState.isCloud = true
      mockBillingState.canAccessSubscriptionFeatures = false
      mockBillingState.initialized = false
      mockBillingState.routing = 'unknown'
      mockBillingState.onInitialize = () => {
        mockBillingState.routing = 'workspace'
        mockBillingState.initialized = true
        mockBillingState.canAccessSubscriptionFeatures = true
      }

      await findCmd('Comfy.QueuePrompt').function()

      expect(app.queuePrompt).toHaveBeenCalledWith(0, 1, expect.anything())
      expect(
        useSubscriptionPaywall().showSubscriptionDialog
      ).not.toHaveBeenCalled()
    })

    it('Comfy.QueuePrompt neither queues nor shows the paywall when billing never loads on Cloud', async () => {
      mockDistributionState.isCloud = true
      mockBillingState.canAccessSubscriptionFeatures = false
      mockBillingState.initialized = false
      mockBillingState.routing = 'unknown'

      await findCmd('Comfy.QueuePrompt').function()

      expect(app.queuePrompt).not.toHaveBeenCalled()
      expect(
        useSubscriptionPaywall().showSubscriptionDialog
      ).not.toHaveBeenCalled()
    })

    it('Comfy.QueuePrompt queues on Cloud with an active subscription', async () => {
      mockDistributionState.isCloud = true

      await findCmd('Comfy.QueuePrompt').function()

      expect(app.queuePrompt).toHaveBeenCalledWith(0, 1, expect.anything())
    })
  })

  describe('Help commands', () => {
    const findCmd = (id: string) =>
      useCoreCommands().find((cmd) => cmd.id === id)!
    const { staticUrls } = useExternalLink()
    let openSpy: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
      openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    })

    it('Comfy.Help.OpenComfyUIIssues opens the GitHub issues URL and tracks telemetry', async () => {
      await findCmd('Comfy.Help.OpenComfyUIIssues').function()

      expect(useTelemetry()?.trackHelpResourceClicked).toHaveBeenCalledWith(
        expect.objectContaining({
          resource_type: 'github',
          is_external: true,
          source: 'menu'
        })
      )
      expect(openSpy).toHaveBeenCalledWith(staticUrls.githubIssues, '_blank')
    })

    it('Comfy.Help.OpenComfyOrgDiscord opens the Discord URL and tracks telemetry', async () => {
      await findCmd('Comfy.Help.OpenComfyOrgDiscord').function()

      expect(useTelemetry()?.trackHelpResourceClicked).toHaveBeenCalledWith(
        expect.objectContaining({
          resource_type: 'discord'
        })
      )
      expect(openSpy).toHaveBeenCalledWith(staticUrls.discord, '_blank')
    })

    it('Comfy.Help.AboutComfyUI opens the About dialog', async () => {
      await findCmd('Comfy.Help.AboutComfyUI').function()

      expect(useSettingsDialog().showAbout).toHaveBeenCalled()
    })
  })

  describe('BrowseModelAssets command', () => {
    const asset = fromPartial<AssetItem>({ id: 'asset-1' })

    const browseModelAssets = () =>
      useCoreCommands().find((cmd) => cmd.id === 'Comfy.BrowseModelAssets')!

    async function selectAssetFromBrowser() {
      vi.mocked(useFeatureFlags().flags).assetsEnabled = true

      await browseModelAssets().function()

      const { onAssetSelected } = mockAssetBrowse.mock.calls[0][0]
      onAssetSelected?.(asset)
    }

    it('does not open the browser when the assets capability is missing', async () => {
      await expect(browseModelAssets().function()).resolves.toBeUndefined()

      expect(mockAssetBrowse).not.toHaveBeenCalled()
    })

    it('starts a model node drag for the selected asset', async () => {
      mockStartModelNodeDrag.mockReturnValue(undefined)

      await selectAssetFromBrowser()

      expect(mockStartModelNodeDrag).toHaveBeenCalledWith(
        asset,
        'asset_browser'
      )
      expect(useToast().toasts).toEqual([])
    })

    it('shows an error toast when the asset cannot start a drag', async () => {
      mockStartModelNodeDrag.mockReturnValue({
        code: 'INVALID_ASSET',
        message: 'Asset has no tags defined',
        assetId: 'asset-1'
      })

      await selectAssetFromBrowser()

      expect(useToast().error).toHaveBeenCalled()
    })

    it('shows a warning toast when the model category has no loader node', async () => {
      mockStartModelNodeDrag.mockReturnValue({
        code: 'NO_PROVIDER',
        message: 'No node provider registered',
        assetId: 'asset-1'
      })

      await selectAssetFromBrowser()

      expect(useToast().warning).toHaveBeenCalled()
      expect(useToast().error).not.toHaveBeenCalled()
    })
  })

  describe('canvas, settings and help commands', () => {
    function findCmd(id: string) {
      const cmd = useCoreCommands().find((c) => c.id === id)
      if (!cmd) expect.fail(`command ${id} is not registered`)
      return cmd
    }

    function useSelectionCanvas(...items: (LGraphNode | LGraphGroup)[]) {
      const graph = new LGraph()
      for (const item of items) graph.add(item)
      const previous = pick(app.canvas, ['graph', 'selectedItems'])
      Object.assign(app.canvas, { graph, selectedItems: new Set(items) })
      onTestFinished(() => {
        Object.assign(app.canvas, previous)
      })
      return graph
    }

    function sizedNode(title: string, pos: [number, number] = [0, 0]) {
      const node = new LGraphNode(title)
      node.pos = pos
      node.size = [200, 100]
      return node
    }

    describe('Undo/Redo', () => {
      it('Comfy.Undo undoes on the active workflow change tracker', async () => {
        await findCmd('Comfy.Undo').function()

        expect(mockChangeTracker.undo).toHaveBeenCalledOnce()
      })

      it('Comfy.Redo redoes on the active workflow change tracker', async () => {
        await findCmd('Comfy.Redo').function()

        expect(mockChangeTracker.redo).toHaveBeenCalledOnce()
      })
    })

    describe('Comfy.Canvas.ToggleLinkVisibility', () => {
      it('hides links when they are visible', async () => {
        const settings = useSettingStore()
        settings.settingValues['Comfy.LinkRenderMode'] = LiteGraph.LINEAR_LINK

        await findCmd('Comfy.Canvas.ToggleLinkVisibility').function()

        expect(settings.get('Comfy.LinkRenderMode')).toBe(LiteGraph.HIDDEN_LINK)
      })

      it('restores the render mode that was visible before hiding', async () => {
        const settings = useSettingStore()
        settings.settingValues['Comfy.LinkRenderMode'] = LiteGraph.LINEAR_LINK
        const toggle = findCmd('Comfy.Canvas.ToggleLinkVisibility')

        await toggle.function()
        await toggle.function()

        expect(settings.get('Comfy.LinkRenderMode')).toBe(LiteGraph.LINEAR_LINK)
      })
    })

    it.for([
      ['Comfy.Canvas.ToggleMinimap', 'Comfy.Minimap.Visible'],
      ['Comfy.ToggleQPOV2', 'Comfy.Queue.QPOV2']
    ] as const)('%s flips %s', async ([id, setting]) => {
      const settings = useSettingStore()
      settings.settingValues[setting] = false

      await findCmd(id).function()
      expect(settings.get(setting)).toBe(true)

      await findCmd(id).function()
      expect(settings.get(setting)).toBe(false)
    })

    describe('Comfy.Canvas.MoveSelectedNodes', () => {
      beforeEach(() => {
        useSettingStore().settingValues['Comfy.SnapToGrid.GridSize'] = 10
      })

      it.for([
        { id: 'Comfy.Canvas.MoveSelectedNodes.Up', pos: [100, 190] },
        { id: 'Comfy.Canvas.MoveSelectedNodes.Down', pos: [100, 210] },
        { id: 'Comfy.Canvas.MoveSelectedNodes.Left', pos: [90, 200] },
        { id: 'Comfy.Canvas.MoveSelectedNodes.Right', pos: [110, 200] }
      ])(
        '$id moves the selection one grid step to $pos',
        async ({ id, pos }) => {
          const node = sizedNode('Moved', [100, 200])
          useSelectionCanvas(node)

          await findCmd(id).function()

          expect([...node.pos]).toEqual(pos)
        }
      )

      it('leaves unselected nodes where they are', async () => {
        const unselected = sizedNode('Unselected', [100, 200])
        const graph = useSelectionCanvas()
        graph.add(unselected)

        await findCmd('Comfy.Canvas.MoveSelectedNodes.Up').function()

        expect([...unselected.pos]).toEqual([100, 200])
      })
    })

    describe('Comfy.ToggleLinear', () => {
      it('enters app mode and records the default keybind source', async () => {
        useCanvasStore().linearMode = false

        await findCmd('Comfy.ToggleLinear').function()

        expect(useCanvasStore().linearMode).toBe(true)
        expect(useTelemetry()?.trackEnterLinear).toHaveBeenCalledWith({
          source: 'keybind'
        })
      })

      it('records the caller-supplied source', async () => {
        useCanvasStore().linearMode = false

        await findCmd('Comfy.ToggleLinear').function({ source: 'menu' })

        expect(useTelemetry()?.trackEnterLinear).toHaveBeenCalledWith({
          source: 'menu'
        })
      })

      it('leaves app mode without recording another entry', async () => {
        useCanvasStore().linearMode = true

        await findCmd('Comfy.ToggleLinear').function()

        expect(useCanvasStore().linearMode).toBe(false)
        expect(useTelemetry()?.trackEnterLinear).not.toHaveBeenCalled()
      })
    })

    describe('Memory commands', () => {
      it.for([
        ['Comfy.Memory.UnloadModels', false],
        ['Comfy.Memory.UnloadModelsAndExecutionCache', true]
      ] as const)(
        '%s frees memory with freeExecutionCache=%s when manual unload is allowed',
        async ([id, freeExecutionCache]) => {
          useSettingStore().settingValues['Comfy.Memory.AllowManualUnload'] =
            true

          await findCmd(id).function()

          expect(api.freeMemory).toHaveBeenCalledWith({ freeExecutionCache })
        }
      )

      it.for([
        'Comfy.Memory.UnloadModels',
        'Comfy.Memory.UnloadModelsAndExecutionCache'
      ])('%s refuses when manual unload is disabled', async (id) => {
        useSettingStore().settingValues['Comfy.Memory.AllowManualUnload'] =
          false

        await findCmd(id).function()

        expect(api.freeMemory).not.toHaveBeenCalled()
        expect(useToast().error).toHaveBeenCalled()
      })
    })

    describe('Comfy.Canvas.FitView', () => {
      function useFitCanvas(empty: boolean) {
        const fitViewToSelectionAnimated = vi.fn()
        Object.assign(app.canvas, { empty, fitViewToSelectionAnimated })
        Object.assign(app.canvas.ds, { getViewportSize: () => [800, 600] })
        onTestFinished(() => {
          Reflect.deleteProperty(app.canvas, 'empty')
          Reflect.deleteProperty(app.canvas, 'fitViewToSelectionAnimated')
          Reflect.deleteProperty(app.canvas.ds, 'getViewportSize')
        })
        return fitViewToSelectionAnimated
      }

      it('reports an empty canvas instead of fitting the view', async () => {
        const fit = useFitCanvas(true)

        await findCmd('Comfy.Canvas.FitView').function()

        expect(fit).not.toHaveBeenCalled()
        expect(useToast().error).toHaveBeenCalled()
      })

      it('fits to the visible viewport when the canvas has content', async () => {
        const fit = useFitCanvas(false)

        await findCmd('Comfy.Canvas.FitView').function()

        expect(fit).toHaveBeenCalledWith({ viewport: [0, 0, 800, 600] })
      })
    })

    it('Comfy.Interrupt interrupts the requested job and tells the user', async () => {
      await findCmd('Comfy.Interrupt').function({ jobId: 'job-1' })

      expect(api.interrupt).toHaveBeenCalledWith('job-1')
      expect(useToast().info).toHaveBeenCalled()
    })

    it('Comfy.ToggleTheme alternates between the dark and light presets', async () => {
      const settings = useSettingStore()
      const theme = useThemeStore()
      const toggleTheme = findCmd('Comfy.ToggleTheme')
      theme.activePresetId = DEFAULT_DARK_THEME_PRESET.id

      await toggleTheme.function()
      expect(settings.get('Comfy.ColorPalette')).toBe(
        DEFAULT_LIGHT_THEME_PRESET.id
      )

      theme.activePresetId = DEFAULT_LIGHT_THEME_PRESET.id
      await toggleTheme.function()
      expect(settings.get('Comfy.ColorPalette')).toBe(
        DEFAULT_DARK_THEME_PRESET.id
      )
    })

    describe('selected node commands', () => {
      it.for([
        ['Comfy.Canvas.ToggleSelectedNodes.Mute', LGraphEventMode.NEVER],
        ['Comfy.Canvas.ToggleSelectedNodes.Bypass', LGraphEventMode.BYPASS]
      ] as const)('%s puts the selection into mode %s', async ([id, mode]) => {
        const node = sizedNode('Toggled')
        useSelectionCanvas(node)

        await findCmd(id).function()

        expect(node.mode).toBe(mode)
      })

      it('Pin pins every selected node', async () => {
        const node = sizedNode('Pinned')
        useSelectionCanvas(node)

        await findCmd('Comfy.Canvas.ToggleSelectedNodes.Pin').function()

        expect(node.pinned).toBe(true)
      })

      it('Collapse collapses every selected node', async () => {
        const node = sizedNode('Collapsed')
        useSelectionCanvas(node)

        await findCmd('Comfy.Canvas.ToggleSelectedNodes.Collapse').function()

        expect(node.collapsed).toBe(true)
      })

      it('Resize sizes every selected node to its computed size', async () => {
        const node = sizedNode('Resized')
        node.size = [999, 999]
        useSelectionCanvas(node)

        await findCmd('Comfy.Canvas.Resize').function()

        expect([...node.size]).toEqual([...node.computeSize()])
      })
    })

    describe('Comfy.Graph.GroupSelectedNodes', () => {
      it('reports an empty selection instead of creating a group', async () => {
        const graph = useSelectionCanvas()

        await findCmd('Comfy.Graph.GroupSelectedNodes').function()

        expect(graph.groups).toHaveLength(0)
        expect(useToast().error).toHaveBeenCalled()
      })

      it('adds a group around the selection and opens its title editor', async () => {
        const node = sizedNode('Grouped', [100, 100])
        const graph = useSelectionCanvas(node)

        await findCmd('Comfy.Graph.GroupSelectedNodes').function()

        expect(graph.groups).toHaveLength(1)
        const [group] = graph.groups
        expect(group.nodes).toContain(node)
        expect(useTitleEditorStore().titleEditorTarget).toBe(group)
      })
    })

    it('Comfy.Graph.ConvertToSubgraph selects the node the conversion produced', async () => {
      const produced = {}
      const graph = app.canvas.graph
      if (!graph) expect.fail('the test canvas has no graph')
      vi.mocked(graph.convertToSubgraph).mockReturnValue(
        fromPartial<ReturnType<LGraph['convertToSubgraph']>>({
          node: produced
        })
      )

      await findCmd('Comfy.Graph.ConvertToSubgraph').function()

      expect(app.canvas.select).toHaveBeenCalledWith(produced)
    })

    it('Comfy.ContactSupport opens the support form in a disowned tab', async () => {
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)

      await findCmd('Comfy.ContactSupport').function()

      expect(openSpy).toHaveBeenCalledWith(
        expect.stringContaining('/forms/question'),
        '_blank',
        'noopener,noreferrer'
      )
    })

    describe('Help links', () => {
      let openSpy: ReturnType<typeof vi.spyOn>

      beforeEach(() => {
        openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
      })

      it('Comfy.Help.OpenComfyUIDocs opens the localised docs and tracks the click', async () => {
        const { buildDocsUrl } = useExternalLink()

        await findCmd('Comfy.Help.OpenComfyUIDocs').function()

        expect(useTelemetry()?.trackHelpResourceClicked).toHaveBeenCalledWith(
          expect.objectContaining({ resource_type: 'docs', source: 'menu' })
        )
        expect(openSpy).toHaveBeenCalledWith(
          buildDocsUrl('/', { campaign: 'help_menu', includeLocale: true }),
          '_blank'
        )
      })

      it('Comfy.Help.OpenComfyUIForum opens the forum and tracks the click', async () => {
        const { staticUrls } = useExternalLink()

        await findCmd('Comfy.Help.OpenComfyUIForum').function()

        expect(useTelemetry()?.trackHelpResourceClicked).toHaveBeenCalledWith(
          expect.objectContaining({
            resource_type: 'help_feedback',
            source: 'menu'
          })
        )
        expect(openSpy).toHaveBeenCalledWith(staticUrls.forum, '_blank')
      })
    })
  })
})
