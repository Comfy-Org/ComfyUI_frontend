import type { ComfyDownloadProgress } from '@comfyorg/comfyui-desktop-bridge-types'
import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { effectScope, markRaw, nextTick, ref } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { attachLegacyUI } from '@/core/legacyUI/attachLegacyUI'
import { customWidgetsExtension } from '@/extensions/core/customWidgets'
import {
  startDesktopHostSession,
  stopDesktopHostSession,
} from '@/platform/auth/desktopHost/desktopHostSession'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { bootstrapTracer } from '@/platform/bootstrap/bootstrapTracer'
import type { WorkflowLoadContext } from '@/platform/bootstrap/bootstrapTracer'
import { loadSerializedNode } from '@/platform/extensions/services/loadSerialisedNode'
import { withGraphConfiguring } from '@/platform/extensions/services/withGraphConfiguring'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { heldForCustomBuild } from '@/platform/workspace/runNeedsCustomBuild'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useLitegraphService } from '@/services/litegraphService'
import { useSubgraphService } from '@/services/subgraphService'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'

import { ComfyApp, app as singletonApp, sanitizeNodeName } from './app'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))

import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import type { NodeExecutionOutput } from '@comfyorg/api-client/executionTypes'
import type { NodeError } from '@comfyorg/api-client/types'
import type { CurveData } from '@comfyorg/graph-model/curve'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { SerialisableGraph } from '@comfyorg/graph-model/serialisation'
import { zeroUuid } from '@comfyorg/graph-model/uuid'
import type {
  ComfyApiWorkflow,
  ComfyWorkflowJSON,
} from '@comfyorg/graph-model/workflowSchema'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { setTelemetryRegistry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import { TelemetryEvents } from '@comfyorg/telemetry/types'

import { installErrorClearingHooks } from '@/composables/graph/useErrorClearingHooks'
import { isGraphLoading } from '@/core/graph/graphLoadState'
import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { addAutogrow } from '@/core/graph/widgets/__fixtures__/dynamicInputHelpers'
import { addValueControlWidget } from '@/core/graph/widgets/valueControlWidgets'
import Load3dUtils from '@/extensions/core/load3d/Load3dUtils'
import { t } from '@/i18n'
import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { onGraphIntent } from '@/lib/litegraph/src/graphIntents'
import type { GraphIntentEvent } from '@/lib/litegraph/src/graphIntents'
import {
  LGraph,
  LGraphCanvas,
  LGraphEventMode,
  LGraphNode,
  LiteGraph,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphData,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { MIME_ASSET_INFO } from '@/platform/assets/constants/assetDrag'
import { extractFilesFromDragEvent } from '@/platform/assets/integration/assetDrop'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { useFreeTierQuota } from '@/platform/billing/subscription/composables/useFreeTierQuota'
import { graphsAwaitingNodeTypes } from '@/platform/customNodes/lateLoading/lateNodeTypes'
import * as distribution from '@/platform/distribution/types'
import type { useExtensionService } from '@/platform/extensions/services/extensionService'
import { isGraphLoadHookOrigin } from '@/platform/extensions/services/extensionService'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import * as keybindingServiceModule from '@/platform/keybindings/keybindingService'
import { useJobModelDownloadStore } from '@/platform/queue/stores/jobModelDownloadStore'
import {
  projectChangedAbort,
  setSelectedProjectId,
} from '@/platform/remote/ingest/selectedProject'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { HostTelemetrySink } from '@/platform/telemetry/providers/host/HostTelemetrySink'
import { runImageOutput } from '@/platform/telemetry/runImageOutput'
import * as executionContextUtils from '@/platform/telemetry/utils/getExecutionContext'
import { isCanvasOwner } from '@/platform/workflow/core/canvasTrackerOwnership'
import {
  getDefaultWorkflow,
  initDefaultWorkflow,
} from '@/platform/workflow/management/services/defaultWorkflowService'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import {
  ComfyWorkflow,
  useWorkflowStore,
} from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import type { useWorkflowValidation } from '@/platform/workflow/validation/composables/useWorkflowValidation'
import { createMissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/__fixtures__/promotedMedia'
import * as missingMediaPipeline from '@/platform/workflowErrors/missingMedia/missingMediaPipeline'
import * as missingMediaScan from '@/platform/workflowErrors/missingMedia/missingMediaScan'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import { useMissingModelDownloadStore } from '@/platform/workflowErrors/missingModel/missingModelDownloadStore'
import { runMissingModelPipeline } from '@/platform/workflowErrors/missingModel/missingModelPipeline'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import { useDeprecatedNodesStore } from '@/platform/workflowErrors/nodeReplacement/deprecatedNodesStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import type { NodeReplacement } from '@/platform/workflowErrors/nodeReplacement/types'
import { useNodeReplacement } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'
import {
  clearProjectWorkflowMeta,
  setProjectWorkflowMeta,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useCanvasResize } from '@/renderer/core/canvas/useCanvasResize'
import { useCanvasScheduler } from '@/renderer/core/canvas/useCanvasScheduler'
import {
  pasteAudioNode,
  pasteAudioNodes,
  pasteImageNode,
  pasteImageNodes,
  pasteVideoNode,
  pasteVideoNodes,
} from '@/renderer/core/clipboard/mediaClipboard'
import { api } from '@/scripts/api'
import { useApp as useAppInstance } from '@/scripts/appInstance'
import { useApp } from '@/scripts/appRegistry'
import { ChangeTracker } from '@/scripts/changeTracker'
import { getWorkflowDataFromFile } from '@/scripts/metadata/parser'
import { useDialogStore } from '@/stores/dialogStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useExecutionStore } from '@/stores/executionStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import {
  createTestCanvas,
  createMockCanvasRenderingContext2D,
  createTestCanvasElement,
  createTestDragAndScale,
  setCanvasVisible,
} from '@/utils/__tests__/canvasTestUtils'
import { createMockChangeTracker } from '@/utils/__tests__/litegraphTestUtils'
import { nodeError, validationError } from '@/utils/__tests__/nodeErrorHelpers'
import { showGraphOnCanvas } from '@/utils/__tests__/viewedRootGraphTestUtils'
import { createNode } from '@/utils/createNode'
import { graphToPrompt } from '@/utils/executionUtil'
import * as litegraphUtil from '@/utils/litegraphUtil'
import { executeWidgetsCallback } from '@/utils/litegraphUtil'
import { applyTextReplacements } from '@/utils/searchAndReplace'

import { markAltDropUsed, showAltDropHint } from './altDropHint'
import type { importA1111 } from './pnginfo'

type WorkflowService = ReturnType<typeof useWorkflowService>
type WorkflowValidation = ReturnType<typeof useWorkflowValidation>

vi.mock(import('firebase/auth'))
vi.mock(import('@/scripts/altDropHint'))

const {
  mockExtensionService,
  mockRefreshMissingModelPipeline,
  mockImportA1111,
  mockWorkflowService,
  mockValidateWorkflow,
} = vi.hoisted(() => ({
  mockExtensionService: {
    invokeExtensions: vi.fn(),
    invokeExtensionsAsync: vi.fn(),
    invokeNodeCreated: vi.fn(),
  },
  mockRefreshMissingModelPipeline: vi.fn(),
  mockImportA1111: vi.fn<typeof importA1111>(),
  mockWorkflowService: {
    beforeLoadNewGraph: vi.fn<WorkflowService['beforeLoadNewGraph']>(),
    afterLoadNewGraph: vi.fn<WorkflowService['afterLoadNewGraph']>(),
    showPendingWarnings: vi.fn<WorkflowService['showPendingWarnings']>(),
    restoreRetainedWorkflow:
      vi.fn<WorkflowService['restoreRetainedWorkflow']>(),
  },
  mockValidateWorkflow: vi.fn<WorkflowValidation['validateWorkflow']>(),
}))

vi.mock(import('@/platform/billing/composables/useBillingDialogs'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'), {
  spy: true,
})

vi.mock(import('@/platform/distribution/types'), { spy: true })

vi.mock(
  import('@/platform/workflow/validation/composables/useWorkflowValidation'),
  () => ({
    useWorkflowValidation: () =>
      fromPartial<WorkflowValidation>({
        validateWorkflow: mockValidateWorkflow,
      }),
  }),
)

vi.mock(import('@/utils/litegraphUtil'), { spy: true })
vi.mock(import('@/utils/createNode'), { spy: true })

vi.mock(import('@/renderer/core/clipboard/mediaClipboard'), () => ({
  pasteAudioNode: vi.fn(),
  pasteAudioNodes: vi.fn(),
  pasteImageNode: vi.fn(),
  pasteImageNodes: vi.fn(),
  pasteVideoNode: vi.fn(),
  pasteVideoNodes: vi.fn(),
}))

vi.mock(import('@/scripts/metadata/parser'), () => ({
  getWorkflowDataFromFile: vi.fn(),
}))

vi.mock(import('@/platform/assets/integration/assetDrop'), { spy: true })
vi.mock(import('@/scripts/appInstance'), () => ({ useApp: vi.fn() }))
vi.mock(import('@/platform/workspace/runNeedsCustomBuild'), { spy: true })

vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })

vi.mock(import('./pnginfo'), () => ({
  importA1111: mockImportA1111,
}))

vi.mock(import('@/renderer/core/canvas/useCanvasResize'), { spy: true })
vi.mock(
  import('@/platform/workflow/management/services/defaultWorkflowService'),
  {
    spy: true,
  },
)
vi.mock(import('@/platform/workflow/management/services/workflowService'), {
  spy: true,
})

vi.mock(import('@/extensions/core/load3d/Load3dUtils'), () => ({
  default: fromAny({
    uploadFile: vi.fn(),
  }),
}))

vi.mock(import('@/platform/extensions/services/extensionService'), () => ({
  isGraphLoadHookOrigin: vi.fn(() => false),
  useExtensionService: vi.fn(() =>
    fromPartial<ReturnType<typeof useExtensionService>>(mockExtensionService),
  ),
}))

vi.mock(
  import('@/platform/workflowErrors/missingModel/missingModelPipeline'),
  () => ({
    refreshMissingModelPipeline: mockRefreshMissingModelPipeline,
    runMissingModelPipeline: vi.fn(),
  }),
)

function createMockNode(
  options: Partial<Record<keyof LGraphNode, unknown>> = {},
) {
  return {
    id: 1,
    pos: [0, 0],
    size: [200, 100],
    type: 'LoadImage',
    connect: vi.fn(),
    getBounding: vi.fn(() => new Float64Array([0, 0, 200, 100])),
    ...options,
  } as LGraphNode
}

function createMockCanvas(): Partial<LGraphCanvas> {
  const mockGraph: Partial<LGraph> = {
    change: vi.fn(),
  }

  return {
    graph: mockGraph as LGraph,
    draw: vi.fn(),
    selectItems: vi.fn(),
    setDirty: vi.fn(),
    setGraph: vi.fn(),
    finalizeGhostPlacement: vi.fn(),
  }
}

function createTestFile(name: string, type: string): File {
  return new File([''], name, { type })
}

/**
 * Point the workflowService mock at the real implementation for tests that
 * exercise the load lifecycle itself rather than app.ts's calls into it.
 */
async function useRealWorkflowService(): Promise<WorkflowService> {
  vi.mocked(useWorkflowService).mockRestore()
  const real = useWorkflowService()
  vi.mocked(useWorkflowService).mockReturnValue(
    fromPartial<WorkflowService>(mockWorkflowService),
  )
  mockWorkflowService.beforeLoadNewGraph.mockImplementation(
    real.beforeLoadNewGraph,
  )
  mockWorkflowService.afterLoadNewGraph.mockImplementation(
    real.afterLoadNewGraph,
  )
  mockWorkflowService.showPendingWarnings.mockImplementation(
    real.showPendingWarnings,
  )
  mockWorkflowService.restoreRetainedWorkflow.mockImplementation(
    real.restoreRetainedWorkflow,
  )
  return real
}

function useRealWorkflowLifecycle() {
  const workflowStore = useWorkflowStore()
  workflowStore.provideChangeTracker(ChangeTracker)
  vi.mocked(workflowStore.createNewTemporary).mockRestore()
  vi.mocked(workflowStore.getWorkflowByPath).mockRestore()
  vi.mocked(workflowStore.isActive).mockRestore()
  vi.mocked(workflowStore.openWorkflow).mockRestore()
  return workflowStore
}

interface ShowGraph {
  app: ComfyApp
  service: WorkflowService
  retained: ComfyWorkflow
}

function markLoaded(workflow: ComfyWorkflow): LoadedComfyWorkflow {
  workflow.changeTracker = createMockChangeTracker()
  workflow.content = '{}'
  workflow.originalContent = '{}'
  return workflow as LoadedComfyWorkflow
}

function rootGraphIdOf(target: ComfyApp): RootGraphId {
  return toRootGraphId(target.rootGraph.id)
}

function createWorkflowGraphData(): ComfyWorkflowJSON {
  return {
    last_node_id: 0,
    last_link_id: 0,
    nodes: [],
    links: [],
    groups: [],
    config: {},
    extra: {},
    version: 0.4,
  }
}

function isReportedMissingNode(
  entry: unknown,
): entry is { type: string; nodeId: string } {
  if (entry === null || typeof entry !== 'object') return false
  if (!('type' in entry) || !('nodeId' in entry)) return false
  return typeof entry.type === 'string' && typeof entry.nodeId === 'string'
}

function hasMarker(node: object | null | undefined): boolean {
  if (node == null || !('widgets_values' in node)) return false
  const values = node.widgets_values
  return Array.isArray(values) && values[0] === 'marker'
}

describe('ComfyApp', () => {
  let app: ComfyApp
  let mockCanvas: LGraphCanvas
  it('stacks imported templates vertically without browser storage', () => {
    const canvas = createTestCanvas(
      new LGraph(),
      createMockCanvasRenderingContext2D(),
    )
    onTestFinished(() => canvas.unbindEvents())
    app.canvas = canvas
    canvas.graph_mouse[0] = 317
    canvas.graph_mouse[1] = 451
    const nodeType = 'test/stacked-template-import'
    LiteGraph.registerNodeType(nodeType, class extends LGraphNode {})
    onTestFinished(() => {
      delete LiteGraph.registered_node_types[nodeType]
    })
    const data = JSON.stringify({
      nodes: [
        {
          id: 7,
          type: nodeType,
          pos: [17, 23],
          size: [140, 80],
          flags: {},
          order: 0,
          mode: 0,
          properties: {},
        },
      ],
      reroutes: [],
    })
    const blocked = () => {
      throw new DOMException('Storage is blocked', 'SecurityError')
    }
    const get = vi.spyOn(localStorage, 'getItem').mockImplementation(blocked)
    const set = vi.spyOn(localStorage, 'setItem').mockImplementation(blocked)
    const remove = vi
      .spyOn(localStorage, 'removeItem')
      .mockImplementation(blocked)
    try {
      app.loadTemplateData({ templates: [{ data }, { data }] })
      expect(canvas.graph?.nodes.map((node) => Array.from(node.pos))).toEqual([
        [317, 451],
        [317, 581],
      ])
    } finally {
      get.mockRestore()
      set.mockRestore()
      remove.mockRestore()
    }
  })

  it('imports legacy template links by relative index rather than serialized node ID', () => {
    const graph = new LGraph()
    const sourceGraph = new LGraph()
    const source = createTestNode(sourceGraph, [], ['MODEL'])
    const target = createTestNode(sourceGraph, ['MODEL'], [])
    source.pos = [11, 17]
    target.pos = [211, 47]
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    onTestFinished(() => canvas.unbindEvents())
    app.canvas = canvas
    canvas.graph_mouse[0] = 317
    canvas.graph_mouse[1] = 451
    const data = JSON.stringify({
      nodes: [
        { ...source.serialize(), id: 41 },
        { ...target.serialize(), id: 87 },
      ],
      links: [[0, 0, 1, 0]],
    })

    app.loadTemplateData({ templates: [{ data }] })

    expect(graph.nodes.map((node) => Array.from(node.pos))).toEqual([
      [317, 451],
      [517, 481],
    ])
    expect(graph.nodes[1].getInputNode(0)).toBe(graph.nodes[0])
  })

  it('applies extension paste overrides when the clipspace editor saves', () => {
    const node = new LGraphNode('original')
    const previousReturnNode = ComfyApp.clipspace_return_node
    onTestFinished(() => {
      ComfyApp.clipspace_return_node = previousReturnNode
    })
    ComfyApp.clipspace_return_node = node
    vi.spyOn(ComfyApp, 'pasteFromClipspace').mockImplementation((target) => {
      target.title = 'extension-edited'
    })

    ComfyApp.onClipspaceEditorSave()

    expect(node.title).toBe('extension-edited')
  })

  beforeEach(() => {
    vi.mocked(createNode).mockResolvedValue(null)
    vi.mocked(executeWidgetsCallback).mockImplementation(() => {})
    vi.mocked(useWorkflowService).mockReturnValue(
      fromPartial<WorkflowService>(mockWorkflowService),
    )
    mockWorkflowService.beforeLoadNewGraph.mockReturnValue(vi.fn())
    app = new ComfyApp()
    vi.mocked(useAppInstance).mockReturnValue(app)
    mockCanvas = createMockCanvas() as LGraphCanvas
    app.canvas = mockCanvas
    ChangeTracker.resetCanvasTrackerForTest()
    useWorkflowStore().activeWorkflow = null
    const temporaryWorkflow = new ComfyWorkflow({
      path: 'workflows/temporary.json',
      modified: 0,
      size: 0,
    })
    vi.mocked(useWorkflowStore().createNewTemporary).mockReturnValue(
      temporaryWorkflow,
    )
    vi.mocked(useWorkflowStore().openWorkflow).mockImplementation(
      async (workflow) => {
        useWorkflowStore().activeWorkflow = markLoaded(workflow)
        return markLoaded(workflow)
      },
    )
    vi.mocked(useApiKeyAuthStore().getApiKey).mockReturnValue(null)
    Object.assign(useApiKeyAuthStore(), { isAuthenticated: false })
    useAuthStore().currentUser = null
    vi.mocked(useAuthStore().getWorkspaceAuthToken).mockResolvedValue(
      'workspace-token',
    )
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'workspace-a',
      workspaceTransitionGeneration: 0,
    })
    vi.mocked(
      useTeamWorkspaceStore().waitForWorkspaceSwitch,
    ).mockResolvedValue()
    mockExtensionService.invokeExtensions.mockReturnValue([])
    mockExtensionService.invokeExtensionsAsync.mockResolvedValue(undefined)
    vi.mocked(extractFilesFromDragEvent).mockResolvedValue([])
    mockImportA1111.mockResolvedValue('imported')
    mockWorkflowService.afterLoadNewGraph.mockResolvedValue()
    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = true
    mockValidateWorkflow.mockReset().mockResolvedValue({ graphData: null })
    vi.mocked(useWorkflowStore().getWorkflowByPath).mockReturnValue(null)
    vi.mocked(useWorkflowStore().isActive).mockReturnValue(false)
    vi.mocked(useSubgraphNavigationStore().updateHash).mockResolvedValue(
      undefined,
    )
    vi.mocked(
      useSubgraphNavigationStore().saveCurrentViewport,
    ).mockImplementation(() => {})
    vi.mocked(useSubgraphNavigationStore().exportState).mockReturnValue([])
    vi.mocked(useSubgraphNavigationStore().restoreState).mockImplementation(
      () => {},
    )
  })

  it('registers the exported singleton for useApp', () => {
    expect(useApp()).toBe(singletonApp)
  })

  describe('loadGraphData', () => {
    it.for([
      {
        name: 'keeps invalid combo values',
        resetInvalidValues: false,
        loadInput: (workflow: ComfyWorkflowJSON) => workflow,
        scheduler: 'invalid',
      },
      {
        name: 'resets invalid combo values',
        resetInvalidValues: true,
        loadInput: () => undefined,
        scheduler: 'normal',
      },
    ])(
      'matches individual node loading: $name',
      async ({ resetInvalidValues, loadInput, scheduler }) => {
        const alwaysSnapToGrid = LiteGraph.alwaysSnapToGrid
        LiteGraph.alwaysSnapToGrid = true
        onTestFinished(() => {
          LiteGraph.alwaysSnapToGrid = alwaysSnapToGrid
        })
        class KSampler extends LGraphNode {
          constructor(title = 'KSampler') {
            super(title)
            this.serialize_widgets = true
            this.addWidget('combo', 'sampler_name', 'euler', () => {}, {
              values: ['euler', 'heun'],
            })
            this.addWidget(
              'combo',
              'control_after_generate',
              'fixed',
              () => {},
              {
                values: ['fixed', 'randomize'],
              },
            )
            this.addWidget('combo', 'scheduler', 'normal', () => {}, {
              values: ['normal', 'karras'],
            })
          }
        }
        LiteGraph.registerNodeType('KSampler', KSampler)
        const fixture = {
          ...createWorkflowGraphData(),
          last_node_id: 3,
          nodes: [
            {
              id: 1,
              type: 'KSampler',
              pos: [13, 27],
              size: [200, 100],
              flags: {},
              order: 0,
              mode: 0,
              properties: {},
              widgets_values: ['sample_heun', true, 'invalid'],
            },
            {
              id: 2,
              type: 'KSampler',
              pos: [313, 27],
              size: [200, 100],
              flags: {},
              order: 1,
              mode: 0,
              properties: { configuredByWorkflow: true },
              widgets_values: ['sample_euler', false, null],
            },
            {
              id: 3,
              type: 'MissingParityNode',
              title: 'Unavailable node',
              pos: [413, 57],
              size: [237, 119],
              flags: {},
              order: 2,
              mode: 0,
              properties: { preserved: 'value' },
              widgets_values: ['unknown'],
            },
          ],
        } satisfies ComfyWorkflowJSON
        useSettingStore().settingValues['Comfy.Validation.Workflows'] = true
        mockValidateWorkflow.mockResolvedValue({ graphData: fixture })
        app.canvasElRef.value = document.createElement('canvas')
        Reflect.set(app, 'rootGraphInternal', new LGraph())

        const peerConfigurations: unknown[] = []
        mockExtensionService.invokeExtensions.mockImplementation(
          (method: string, node?: LGraphNode) => {
            if (method === 'loadedGraphNode' && node?.id === toNodeId(1)) {
              peerConfigurations.push(
                app.rootGraph.getNodeById(toNodeId(2))?.properties
                  .configuredByWorkflow,
              )
            }
            return []
          },
        )
        await app.loadGraphData(loadInput(fixture), false, true, null)
        expect(peerConfigurations).toEqual([true])
        mockExtensionService.invokeExtensions.mockReturnValue([])
        const graph = new LGraph()
        const individuallyLoaded = withGraphConfiguring(() =>
          fixture.nodes.map((info) =>
            loadSerializedNode(graph, structuredClone(info), {
              resetInvalidValues,
            }),
          ),
        )

        expect(individuallyLoaded.map((node) => node.serialize())).toEqual(
          app.rootGraph.nodes.map((node) => node.serialize()),
        )
        expect(
          individuallyLoaded.map((node) => node.serialize().widgets_values),
        ).toEqual([
          ['heun', 'randomize', scheduler],
          ['euler', 'fixed', 'normal'],
          ['unknown'],
        ])
        expect(individuallyLoaded[2].has_errors).toBe(true)
      },
    )

    it('keeps configuring state through nested callbacks and clears it after failure', () => {
      const failure = new Error('extension failed')
      expect(() =>
        withGraphConfiguring(() => {
          expect(app.configuringGraph).toBe(true)
          withGraphConfiguring(() => expect(app.configuringGraph).toBe(true))
          expect(app.configuringGraph).toBe(true)
          throw failure
        }),
      ).toThrow(failure)
      expect(app.configuringGraph).toBe(false)
    })

    const reloadedRootGraphId = toRootGraphId(
      '11111111-1111-4111-8111-111111111111',
    )

    function reloadedWorkflowData(): ComfyWorkflowJSON {
      return { ...createWorkflowGraphData(), id: reloadedRootGraphId }
    }

    function prepareResourceReload() {
      app.canvasElRef.value = document.createElement('canvas')
      const rootGraph = new LGraph()
      rootGraph.id = reloadedRootGraphId
      Reflect.set(app, 'rootGraphInternal', rootGraph)
      const store = useExecutionErrorStore()
      useMissingModelStore().setMissingModels(reloadedRootGraphId, [
        {
          nodeId: createNodeExecutionId([1]),
          nodeType: 'CheckpointLoaderSimple',
          widgetName: 'ckpt_name',
          name: 'model.safetensors',
          isAssetSupported: false,
          isMissing: true,
        },
      ])
      return store
    }

    it.for(['immediate', 'deferred', 'unverified', 'skipped'] as const)(
      'retires reloaded resource errors only after successful verification: %s',
      async (verification) => {
        const store = prepareResourceReload()
        const absorbed = validationError('value_not_in_list', 'ckpt_name', {
          received_value: 'model.safetensors',
        })
        const unrelated = validationError('required_input_missing', 'positive')
        store.recordNodeErrors(reloadedRootGraphId, {
          '1': nodeError([absorbed, unrelated]),
        })

        let finishModels:
          | ((candidates: MissingModelCandidate[]) => void)
          | undefined
        let finishMedia:
          | ((candidates: MissingMediaCandidate[]) => void)
          | undefined
        vi.mocked(runMissingModelPipeline).mockImplementation(
          async ({ onVerified }) => {
            finishModels = onVerified
            if (verification === 'immediate') onVerified?.([])
            return {
              missingModels: [],
              confirmedCandidates: [],
              surfaced: Promise.resolve(),
            }
          },
        )
        vi.spyOn(
          missingMediaPipeline,
          'runMissingMediaPipeline',
        ).mockImplementation(async ({ onVerified }) => {
          finishMedia = onVerified
          if (verification === 'immediate') onVerified?.([])
        })

        await app.loadGraphData(reloadedWorkflowData(), false, true, null, {
          skipAssetScans: verification === 'skipped',
        })

        if (verification === 'immediate') {
          expect(
            store.nodeErrorsFor(reloadedRootGraphId)?.['1'].errors,
          ).toEqual([unrelated])
          return
        }
        expect(store.nodeErrorsFor(reloadedRootGraphId)?.['1'].errors).toEqual([
          absorbed,
          unrelated,
        ])
        if (verification === 'skipped') {
          expect(
            useMissingModelStore().missingModelCandidatesFor(
              reloadedRootGraphId,
            ),
            'a load that skips asset scans keeps the graph verdict it already has',
          ).toHaveLength(1)
          return
        }
        if (verification !== 'deferred') return
        expect(finishModels).toBeTypeOf('function')
        expect(finishMedia).toBeTypeOf('function')
        finishModels?.([])
        expect(store.nodeErrorsFor(reloadedRootGraphId)?.['1'].errors).toEqual([
          unrelated,
        ])
        finishMedia?.([])
        expect(store.nodeErrorsFor(reloadedRootGraphId)?.['1'].errors).toEqual([
          unrelated,
        ])
      },
    )

    it.for([
      { restoreHistory: true, replacementMode: 'Never' },
      { restoreHistory: false, replacementMode: undefined },
    ] as const)(
      'scans models with replacement mode $replacementMode when restoreHistory is $restoreHistory',
      async ({ restoreHistory, replacementMode }) => {
        prepareResourceReload()

        await app.loadGraphData(createWorkflowGraphData(), false, true, null, {
          restoreHistory,
        })

        expect(
          vi.mocked(runMissingModelPipeline).mock.lastCall?.[0].replacementMode,
        ).toBe(replacementMode)
      },
    )

    it('retires verified model errors while preserving errors from failed media verification', async () => {
      const store = prepareResourceReload()
      const media = createMissingMediaCandidate([toNodeId(2)], {
        name: 'portrait.png',
      })
      useMissingMediaStore().setMissingMedia(reloadedRootGraphId, [media])
      const mediaError = validationError('value_not_in_list', 'image', {
        received_value: 'portrait.png',
      })
      const unrelated = validationError('required_input_missing', 'positive')
      store.recordNodeErrors(reloadedRootGraphId, {
        '1': nodeError([
          validationError('value_not_in_list', 'ckpt_name', {
            received_value: 'model.safetensors',
          }),
          unrelated,
        ]),
        '2': nodeError([mediaError]),
      })

      vi.mocked(runMissingModelPipeline).mockImplementation(
        async ({ onVerified }) => {
          onVerified?.([])
          return {
            missingModels: [],
            confirmedCandidates: [],
            surfaced: Promise.resolve(),
          }
        },
      )
      vi.spyOn(missingMediaScan, 'scanAllMediaCandidates').mockReturnValue([
        { ...media, isMissing: undefined },
      ])
      vi.spyOn(
        missingMediaScan,
        'isMissingMediaCandidateScopeActive',
      ).mockReturnValue(true)
      vi.spyOn(missingMediaScan, 'verifyMediaCandidates').mockRejectedValue(
        new Error('asset service unavailable'),
      )

      await app.loadGraphData(reloadedWorkflowData(), false, true, null)

      await vi.waitFor(() => {
        expect(useToast().warning).toHaveBeenCalledWith(
          t('toastMessages.missingMediaVerificationFailed'),
          { duration: 5000 },
        )
      })
      expect(store.nodeErrorsFor(reloadedRootGraphId)).toEqual({
        '1': nodeError([unrelated]),
        '2': nodeError([mediaError]),
      })
    })

    it('offers to migrate legacy reroutes and dismisses the offer once migrated', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      const legacyReroute = {
        ...createWorkflowGraphData(),
        nodes: [
          {
            id: 1,
            type: 'Reroute',
            pos: [0, 0],
            size: [75, 26],
            flags: {},
            order: 0,
            mode: 0,
            properties: {},
          },
        ],
      } satisfies ComfyWorkflowJSON

      await app.loadGraphData(legacyReroute, false, true, null, {
        checkForRerouteMigration: true,
      })
      const [offer] = useToast().toasts
      expect(offer).toEqual(
        expect.objectContaining({
          actions: [expect.objectContaining({ label: t('g.migrate') })],
          kind: 'warning',
          title: t('toastMessages.migrateToLitegraphReroute'),
        }),
      )
      const reload = vi.spyOn(app, 'loadGraphData').mockResolvedValue(true)

      await offer.actions[0]?.onClick()

      const [migrated] = reload.mock.calls[0]
      expect(migrated?.nodes.map((node) => node.type)).not.toContain('Reroute')
      expect(useToast().toasts).toEqual([])
    })

    function reportedMissingNodeTypes(): { type: string; nodeId: string }[] {
      const calls = mockExtensionService.invokeExtensionsAsync.mock.calls
      let reported: { type: string; nodeId: string }[] = []
      for (const call of calls) {
        const [hook, types] = call
        if (hook !== 'afterConfigureGraph' || !Array.isArray(types)) continue
        const next: { type: string; nodeId: string }[] = []
        for (const entry of types) {
          if (!isReportedMissingNode(entry)) continue
          next.push({ type: entry.type, nodeId: entry.nodeId })
        }
        reported = next
      }
      return reported
    }

    async function loadSingleNode(type: string, title?: string) {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      mockExtensionService.invokeExtensionsAsync.mockClear()
      const workflow = {
        ...createWorkflowGraphData(),
        last_node_id: 1,
        nodes: [
          {
            id: 1,
            type,
            ...(title === undefined ? {} : { title }),
            pos: [0, 0],
            size: [300, 120],
            flags: {},
            order: 0,
            mode: 0,
            properties: {},
            widgets_values: [0.5],
          },
        ],
      } satisfies ComfyWorkflowJSON
      await app.loadGraphData(workflow, false, true, null)
      return workflow
    }

    it('gate0-24292: keeps the exact type of a missing node through load and serialize', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      const type = 'LayerColor: Brightness & Contrast'
      const workflow = {
        ...createWorkflowGraphData(),
        last_node_id: 1,
        nodes: [
          {
            id: 1,
            type,
            pos: [0, 0],
            size: [300, 120],
            flags: {},
            order: 0,
            mode: 0,
            properties: {},
            widgets_values: [0.5],
          },
        ],
      } satisfies ComfyWorkflowJSON

      await app.loadGraphData(workflow, false, true, null)

      expect(workflow.nodes[0].type).toBe(type)
      const saved = app.rootGraph.serialize()
      expect(saved.nodes.map((n) => n.type)).toEqual([type])
    })

    it.for([
      { label: 'less-than', type: 'Pack: A < B' },
      { label: 'greater-than', type: 'Pack: A > B' },
      { label: 'double-quote', type: 'Pack: A " B' },
      { label: 'single-quote', type: "Pack: A ' B" },
      { label: 'backtick', type: 'Pack: A ` B' },
      { label: 'equals', type: 'Pack: A = B' },
      { label: 'mix', type: 'Pack: <&>="\'`' },
    ])('keeps a missing node type containing $label', async ({ type }) => {
      const workflow = await loadSingleNode(type)
      expect(workflow.nodes[0].type).toBe(type)
      const saved = app.rootGraph.serialize()
      expect(saved.nodes.map((node) => node.type)).toEqual([type])
      expect(saved.nodes[0]).not.toHaveProperty('comfyOriginalMissingType')
      expect(reportedMissingNodeTypes()).toEqual([{ type, nodeId: '1' }])
    })

    it('keeps distinct missing types that sanitize to the same string', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      const first = 'A&B'
      const second = 'A<B'
      const workflow = {
        ...createWorkflowGraphData(),
        last_node_id: 2,
        nodes: [first, second].map((type, index) => ({
          id: index + 1,
          type,
          pos: [0, index * 160],
          size: [300, 120],
          flags: {},
          order: index,
          mode: 0,
          properties: {},
          widgets_values: [0.5],
        })),
      } satisfies ComfyWorkflowJSON

      await app.loadGraphData(workflow, false, true, null)

      expect(workflow.nodes.map((node) => node.type)).toEqual([first, second])
      const saved = app.rootGraph.serialize()
      expect(saved.nodes.map((node) => node.type)).toEqual([first, second])
    })

    it('keeps a missing placeholder live type sanitized', async () => {
      const type = 'LayerColor: Brightness & Contrast'
      await loadSingleNode(type)
      const live = app.rootGraph.getNodeById(toNodeId(1))
      expect(live?.type).toBe(sanitizeNodeName(type))
      expect(reportedMissingNodeTypes()).toEqual([{ type, nodeId: '1' }])
    })

    it('leaves a registered node type that contains stripped characters unchanged', async () => {
      const type = 'Registered & Node'
      LiteGraph.registerNodeType(type, class extends LGraphNode {})
      onTestFinished(() => {
        delete LiteGraph.registered_node_types[type]
      })
      const workflow = await loadSingleNode(type)
      expect(workflow.nodes[0].type).toBe(type)
      const live = app.rootGraph.getNodeById(toNodeId(1))
      expect(live?.type).toBe(type)
      expect(live?.constructor).not.toBe(LGraphNode)
      const saved = app.rootGraph.serialize()
      expect(saved.nodes.map((node) => node.type)).toEqual([type])
    })

    it('r2-repro-r4696004155: keeps a missing type whose stripped form is a registered type', async () => {
      const registered = 'AB'
      const type = 'A&B'
      LiteGraph.registerNodeType(registered, class extends LGraphNode {})
      onTestFinished(() => {
        delete LiteGraph.registered_node_types[registered]
      })
      const workflow = await loadSingleNode(type)
      expect(workflow.nodes[0].type).toBe(type)
      expect(reportedMissingNodeTypes()).toEqual([{ type, nodeId: '1' }])
      const live = app.rootGraph.getNodeById(toNodeId(1))
      const saved = app.rootGraph.serialize()
      expect(saved.nodes.map((node) => node.type)).toEqual([type])
      expect(JSON.stringify(saved)).not.toContain('comfyOriginalMissingType')
      expect(live?.constructor).toBe(LGraphNode)
      expect(live?.type).toBe(registered)
      expect(saved.nodes[0]).not.toHaveProperty('title')
    })

    it('r2-title-probe: placeholder title shows the original missing type', async () => {
      const type = 'LayerColor: Brightness & Contrast'
      await loadSingleNode(type)
      const live = app.rootGraph.getNodeById(toNodeId(1))
      const shown = live?.getTitle() ?? `❌ ${live?.type}`
      expect(shown).toBe(type)
      const saved = app.rootGraph.serialize()
      expect(saved.nodes[0]).not.toHaveProperty('title')

      const title = 'Keep me'
      await loadSingleNode(type, title)
      const titled = app.rootGraph.getNodeById(toNodeId(1))
      expect(titled?.getTitle()).toBe(title)
      const titledSaved = app.rootGraph.serialize()
      expect(titledSaved.nodes[0]?.title).toBe(title)
      expect(titledSaved.nodes.map((node) => node.type)).toEqual([type])
    })

    it('keeps the original type of one missing subgraph node used by two containers', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      mockExtensionService.invokeExtensionsAsync.mockClear()
      const type = 'Shared: Brightness & Contrast'
      const subgraphId = '11111111-1111-4111-8111-111111111111'
      onTestFinished(() => {
        delete LiteGraph.registered_node_types[subgraphId]
      })
      const workflow = zComfyWorkflow.parse({
        ...createWorkflowGraphData(),
        last_node_id: 7,
        nodes: [1, 2].map((id, index) => ({
          id,
          type: subgraphId,
          pos: [0, index * 180],
          size: [200, 100],
          flags: {},
          order: index,
          mode: 0,
          properties: {},
        })),
        definitions: {
          subgraphs: [
            {
              id: subgraphId,
              version: 1,
              revision: 0,
              name: 'Shared',
              state: {
                lastNodeId: 7,
                lastLinkId: 0,
                lastGroupId: 0,
                lastRerouteId: 0,
              },
              inputNode: { id: -10, bounding: [0, 0, 120, 60] },
              outputNode: { id: -20, bounding: [200, 0, 120, 60] },
              nodes: [
                {
                  id: 7,
                  type,
                  pos: [0, 0],
                  size: [200, 80],
                  flags: {},
                  order: 0,
                  mode: 0,
                  properties: {},
                  widgets_values: ['marker'],
                },
              ],
            },
          ],
        },
      })

      await app.loadGraphData(workflow, false, true, null)
      useNodeDefStore().removeNodeDef(subgraphId)

      expect(reportedMissingNodeTypes()).toEqual([
        { type, nodeId: '1:7' },
        { type, nodeId: '2:7' },
      ])
      const defined = workflow.definitions?.subgraphs[0]?.nodes.find(hasMarker)
      expect(defined?.type).toBe(type)
      const saved = app.rootGraph.serialize()
      const savedSubgraphs = saved.definitions?.subgraphs ?? []
      const savedInner = savedSubgraphs
        .flatMap((definition) => definition.nodes)
        .find(hasMarker)
      expect(savedInner?.type).toBe(type)
      expect(savedInner).not.toHaveProperty('comfyOriginalMissingType')
      const live = [...app.rootGraph.subgraphs.values()].flatMap((subgraph) => [
        ...subgraph.nodes,
      ])
      expect(
        live.filter((node) => node.type === sanitizeNodeName(type)),
      ).toHaveLength(1)
    })

    it('keeps a colliding missing type inside a shared subgraph used by two containers', async () => {
      const registered = 'AB'
      const type = 'A&B'
      LiteGraph.registerNodeType(registered, class extends LGraphNode {})
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      mockExtensionService.invokeExtensionsAsync.mockClear()
      const subgraphId = '22222222-2222-4222-8222-222222222222'
      onTestFinished(() => {
        delete LiteGraph.registered_node_types[registered]
        delete LiteGraph.registered_node_types[subgraphId]
      })
      const workflow = zComfyWorkflow.parse({
        ...createWorkflowGraphData(),
        last_node_id: 7,
        nodes: [1, 2].map((id, index) => ({
          id,
          type: subgraphId,
          pos: [0, index * 180],
          size: [200, 100],
          flags: {},
          order: index,
          mode: 0,
          properties: {},
        })),
        definitions: {
          subgraphs: [
            {
              id: subgraphId,
              version: 1,
              revision: 0,
              name: 'Shared',
              state: {
                lastNodeId: 7,
                lastLinkId: 0,
                lastGroupId: 0,
                lastRerouteId: 0,
              },
              inputNode: { id: -10, bounding: [0, 0, 120, 60] },
              outputNode: { id: -20, bounding: [200, 0, 120, 60] },
              nodes: [
                {
                  id: 7,
                  type,
                  pos: [0, 0],
                  size: [200, 80],
                  flags: {},
                  order: 0,
                  mode: 0,
                  properties: {},
                  widgets_values: ['marker'],
                },
              ],
            },
          ],
        },
      })

      await app.loadGraphData(workflow, false, true, null)
      useNodeDefStore().removeNodeDef(subgraphId)

      expect(reportedMissingNodeTypes()).toEqual([
        { type, nodeId: '1:7' },
        { type, nodeId: '2:7' },
      ])
      const defined = workflow.definitions?.subgraphs[0]?.nodes.find(hasMarker)
      expect(defined?.type).toBe(type)
      const saved = app.rootGraph.serialize()
      const savedSubgraphs = saved.definitions?.subgraphs ?? []
      const savedInner = savedSubgraphs
        .flatMap((definition) => definition.nodes)
        .find((node) => node?.id === 7)
      expect(savedInner?.type).toBe(type)
      expect(JSON.stringify(saved)).not.toContain('comfyOriginalMissingType')
      expect(savedInner).not.toHaveProperty('title')
      const live = [...app.rootGraph.subgraphs.values()].flatMap((subgraph) => [
        ...subgraph.nodes,
      ])
      const placeholders = live.filter(
        (node) => node.constructor === LGraphNode,
      )
      expect(placeholders).toHaveLength(1)
      expect(placeholders[0]?.type).toBe(registered)
      expect(placeholders[0]?.last_serialization?.type).toBe(type)
    })

    it('restores original missing node serialization before onGraphConfigured and onAfterGraphConfigured run', async () => {
      const observerType = 'TestConfigureObserver'
      const missingType = 'A&B'
      const snapshots: Partial<
        Record<
          'onGraphConfigured' | 'onAfterGraphConfigured',
          ReturnType<LGraph['serialize']>
        >
      > = {}
      const liveTypesDuringCallbacks: Record<string, string | undefined> = {}

      class ObserverNode extends LGraphNode {
        override onGraphConfigured(): void {
          const root = this.graph?.rootGraph
          if (!root) return
          snapshots.onGraphConfigured = root.serialize()
          liveTypesDuringCallbacks.onGraphConfigured = root.getNodeById(
            toNodeId(2),
          )?.type
        }
        override onAfterGraphConfigured(): void {
          const root = this.graph?.rootGraph
          if (!root) return
          snapshots.onAfterGraphConfigured = root.serialize()
          liveTypesDuringCallbacks.onAfterGraphConfigured = root.getNodeById(
            toNodeId(2),
          )?.type
        }
      }

      LiteGraph.registerNodeType(observerType, ObserverNode)
      onTestFinished(() => {
        delete LiteGraph.registered_node_types[observerType]
      })

      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', app.createRootGraph())
      const workflow = {
        ...createWorkflowGraphData(),
        last_node_id: 2,
        nodes: [
          {
            id: 1,
            type: observerType,
            pos: [0, 0],
            size: [200, 100],
            flags: {},
            order: 0,
            mode: 0,
            properties: {},
          },
          {
            id: 2,
            type: missingType,
            pos: [240, 0],
            size: [200, 100],
            flags: {},
            order: 1,
            mode: 0,
            properties: {},
            widgets_values: [0.5],
          },
        ],
      } satisfies ComfyWorkflowJSON

      await app.loadGraphData(workflow, false, true, null)

      expect(
        snapshots.onGraphConfigured?.nodes.find((node) => node.id === 2)?.type,
      ).toBe(missingType)
      expect(JSON.stringify(snapshots.onGraphConfigured)).not.toContain(
        'comfyOriginalMissingType',
      )
      expect(liveTypesDuringCallbacks.onGraphConfigured).toBe(
        sanitizeNodeName(missingType),
      )

      expect(
        snapshots.onAfterGraphConfigured?.nodes.find((node) => node.id === 2)
          ?.type,
      ).toBe(missingType)
      expect(JSON.stringify(snapshots.onAfterGraphConfigured)).not.toContain(
        'comfyOriginalMissingType',
      )
      expect(liveTypesDuringCallbacks.onAfterGraphConfigured).toBe(
        sanitizeNodeName(missingType),
      )
    })

    it('sanitizes restored missing placeholder live types after a failed clean reload rollback', async () => {
      const missingType = 'A&B'
      app.canvasElRef.value = document.createElement('canvas')
      const workflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/owned-missing.json',
          modified: 0,
          size: 0,
        }),
      )
      const graph = app.createRootGraph()
      workflow.adoptGraph(graph)
      useWorkflowStore().attachWorkflow(workflow)
      Reflect.set(app, 'rootGraphInternal', graph)

      const initialWorkflow = {
        ...createWorkflowGraphData(),
        last_node_id: 1,
        nodes: [
          {
            id: 1,
            type: missingType,
            pos: [0, 0],
            size: [300, 120],
            flags: {},
            order: 0,
            mode: 0,
            properties: {},
            widgets_values: [0.5],
          },
        ],
      } satisfies ComfyWorkflowJSON

      await app.loadGraphData(initialWorkflow, false, true, workflow)

      const beforeRollback = graph.getNodeById(toNodeId(1))
      expect(beforeRollback?.type).toBe(sanitizeNodeName(missingType))
      expect(beforeRollback?.title).toBe(missingType)

      vi.when(mockExtensionService.invokeExtensionsAsync)
        .calledWith(
          'beforeConfigureGraph',
          expect.anything(),
          expect.anything(),
          expect.anything(),
        )
        .thenRejectOnce(new Error('beforeConfigureGraph failed'))

      await expect(
        app.loadGraphData(createWorkflowGraphData(), true, true, workflow),
      ).resolves.toBe(false)

      const afterRollback = graph.getNodeById(toNodeId(1))
      expect(afterRollback?.constructor).toBe(LGraphNode)
      expect(afterRollback?.type).toBe(sanitizeNodeName(missingType))
      expect(afterRollback?.title).toBe(missingType)
      const saved = graph.serialize()
      expect(saved.nodes.map((node) => node.type)).toEqual([missingType])
      expect(saved.nodes[0]).not.toHaveProperty('title')
      expect(JSON.stringify(saved)).not.toContain('comfyOriginalMissingType')
    })

    it('sends one workflow import event to the Desktop bridge per load', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      mockWorkflowService.afterLoadNewGraph.mockResolvedValue()
      const capture = vi.fn()
      const previousBridge = window.__comfyDesktop2
      window.__comfyDesktop2 = { isRemote: () => false, Telemetry: { capture } }
      const registry = new TelemetryRegistry()
      registry.registerProvider(new HostTelemetrySink())
      setTelemetryRegistry(registry)
      onTestFinished(() => {
        setTelemetryRegistry(null)
        if (previousBridge) window.__comfyDesktop2 = previousBridge
        else delete window.__comfyDesktop2
      })

      await app.loadGraphData(createWorkflowGraphData(), true, true, null, {
        openSource: 'file_drop',
        fileDrop: { fileKind: 'video', altHeld: false },
      })

      expect(capture).toHaveBeenCalledExactlyOnceWith(
        TelemetryEvents.WORKFLOW_IMPORTED,
        {
          missing_node_count: 0,
          missing_node_types: [],
          missing_node_packs: [],
          open_source: 'file_drop',
          file_kind: 'video',
          alt_held: false,
          frontend_version: __COMFYUI_FRONTEND_VERSION__,
          frontend_commit: __COMFYUI_FRONTEND_COMMIT__,
        },
      )
    })

    it('reports the dropped file kind and Alt state on workflow_opened', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      mockWorkflowService.afterLoadNewGraph.mockResolvedValue()
      const trackWorkflowOpened = vi.fn()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackWorkflowOpened })
      setTelemetryRegistry(registry)
      onTestFinished(() => setTelemetryRegistry(null))

      await app.loadGraphData(createWorkflowGraphData(), true, true, null, {
        openSource: 'file_drop',
        fileDrop: { fileKind: 'video', altHeld: false },
      })

      expect(trackWorkflowOpened).toHaveBeenCalledWith(
        expect.objectContaining({
          open_source: 'file_drop',
          file_kind: 'video',
          alt_held: false,
        }),
      )
    })

    it('forwards search attribution and canonical templateName from loadGraphData into the activated workflow and queued snapshot', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      useRealWorkflowLifecycle()
      await useRealWorkflowService()

      await app.loadGraphData(
        createWorkflowGraphData(),
        true,
        true,
        'Display Title',
        {
          openSource: 'launcher_search',
          searchId: 'search-load-1',
          searchSessionId: 'session-load-1',
          templateName: 'flux_canonical',
          skipAssetScans: true,
        },
      )

      expect(executionContextUtils.getQueuedExecutionSnapshot()).toEqual({
        is_template: true,
        workflow_name: 'flux_canonical',
        is_app: false,
        is_app_mode: false,
        search_id: 'search-load-1',
        search_session_id: 'session-load-1',
      })
    })

    it('reports a subgraph node whose definition only another workflow has as missing', async () => {
      const foreignSubgraphType = '00000000-0000-4000-8000-0000000003b1'
      const foreignDefinition = createTestSubgraphData({
        id: foreignSubgraphType,
      })
      useSubgraphService().registerNewSubgraph(
        createTestRootGraph().createSubgraph(foreignDefinition),
        foreignDefinition,
      )
      expect(
        LiteGraph.registered_node_types[foreignSubgraphType]?.prototype,
      ).toBeInstanceOf(SubgraphNode)
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      mockWorkflowService.afterLoadNewGraph.mockResolvedValue()
      const trackWorkflowOpened = vi.fn()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackWorkflowOpened })
      setTelemetryRegistry(registry)
      onTestFinished(() => setTelemetryRegistry(null))

      await app.loadGraphData(
        {
          ...createWorkflowGraphData(),
          last_node_id: 1,
          nodes: [
            {
              id: 1,
              type: foreignSubgraphType,
              pos: [0, 0],
              size: [100, 100],
              flags: {},
              order: 0,
              mode: 0,
              properties: {},
            },
          ],
        },
        true,
        true,
        null,
        { openSource: 'file_button' },
      )

      expect(trackWorkflowOpened).toHaveBeenCalledWith(
        expect.objectContaining({
          missing_node_count: 1,
          missing_node_types: [foreignSubgraphType],
        }),
      )
    })

    it('omits drop detail from workflow_opened for other open sources', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      mockWorkflowService.afterLoadNewGraph.mockResolvedValue()
      const trackWorkflowOpened = vi.fn()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackWorkflowOpened })
      setTelemetryRegistry(registry)
      onTestFinished(() => setTelemetryRegistry(null))

      await app.loadGraphData(createWorkflowGraphData(), true, true, null, {
        openSource: 'file_button',
      })

      expect(trackWorkflowOpened).toHaveBeenCalledOnce()
      const [payload] = trackWorkflowOpened.mock.calls[0]
      expect(payload).not.toHaveProperty('file_kind')
      expect(payload).not.toHaveProperty('alt_held')
    })

    it('replaces canvas ownership after preparing the outgoing workflow', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      mockWorkflowService.afterLoadNewGraph.mockResolvedValue()
      const replaceCanvas = vi.fn()
      mockWorkflowService.beforeLoadNewGraph.mockReturnValue(replaceCanvas)

      await app.loadGraphData(createWorkflowGraphData())

      expect(mockWorkflowService.beforeLoadNewGraph).toHaveBeenCalledOnce()
      expect(replaceCanvas).toHaveBeenCalledOnce()
      expect(
        mockWorkflowService.beforeLoadNewGraph.mock.invocationCallOrder[0],
      ).toBeLessThan(replaceCanvas.mock.invocationCallOrder[0])
    })

    it('waits for the beforeLoadGraph hook before replacing canvas ownership', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      mockWorkflowService.afterLoadNewGraph.mockResolvedValue()
      const replaceCanvas = vi.fn()
      mockWorkflowService.beforeLoadNewGraph.mockReturnValue(replaceCanvas)
      let finishHook = () => {}
      const hook = new Promise<void>((resolve) => {
        finishHook = resolve
      })
      mockExtensionService.invokeExtensionsAsync.mockImplementationOnce(
        async () => hook,
      )

      const load = app.loadGraphData(createWorkflowGraphData())
      await vi.waitFor(() =>
        expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
          'beforeLoadGraph',
        ),
      )

      expect(replaceCanvas).not.toHaveBeenCalled()

      finishHook()
      await load

      expect(replaceCanvas).toHaveBeenCalledOnce()
    })

    it('forwards clean and navigation intent to workflow navigation', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())

      await app.loadGraphData(createWorkflowGraphData(), false, true, null, {
        workflowNavigationId: 42,
      })

      expect(mockWorkflowService.beforeLoadNewGraph).toHaveBeenCalledWith(false)
      expect(useSubgraphNavigationStore().updateHash).toHaveBeenCalledWith(
        'workflow-load',
        42,
      )
    })
    it('skips a load requested before the root graph exists instead of crashing', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      const workflow = new ComfyWorkflow({
        path: 'workflows/early.json',
        modified: 0,
        size: 0,
      })

      await expect(
        app.loadGraphData(createWorkflowGraphData(), true, true, workflow),
      ).resolves.toBe(false)

      expect(mockWorkflowService.beforeLoadNewGraph).not.toHaveBeenCalled()
      expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
        'onGraphLoadError',
        expect.objectContaining({
          message: expect.stringContaining('before the app finished starting'),
        }),
      )
      expect(app.isGraphReady).toBe(false)
    })

    it('suppresses the workflow reset for a default clean load', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())

      await app.loadGraphData(createWorkflowGraphData())

      expect(mockWorkflowService.beforeLoadNewGraph).toHaveBeenCalledWith(true)
      expect(useSubgraphNavigationStore().updateHash).toHaveBeenCalledWith(
        'workflow-load',
        undefined,
      )
    })

    function traceWorkflowLoads(): WorkflowLoadContext[] {
      const traced: WorkflowLoadContext[] = []
      vi.spyOn(bootstrapTracer, 'traceWorkflowVital').mockImplementation(
        async (_vital, work, describe) => {
          const result = await work()
          traced.push(describe(result))
          return result
        },
      )
      return traced
    }

    it('reports the load outcome explicitly: true on success', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())

      await expect(app.loadGraphData(createWorkflowGraphData())).resolves.toBe(
        true,
      )
    })

    it('resolves false, not rejects, when graph configure fails', async () => {
      const traced = traceWorkflowLoads()
      app.canvasElRef.value = document.createElement('canvas')
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      vi.spyOn(graph, 'configure').mockImplementation(() => {
        throw new Error('bad workflow json')
      })
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')

      await expect(
        app.loadGraphData(createWorkflowGraphData(), false, true, null, {
          workflowNavigationId: 7,
        }),
      ).resolves.toBe(false)

      expect(showDialog).toHaveBeenCalledOnce()
      expect(useSubgraphNavigationStore().updateHash).toHaveBeenCalledWith(
        'workflow-load',
        7,
      )
      expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
        'onGraphLoadError',
        expect.objectContaining({ message: 'bad workflow json' }),
      )
      expect(traced).toEqual([{ outcome: 'failed' }])
    })

    it('keeps the graph contents and awaiting node types when post-configure node resizing fails', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      const workflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/reload.json',
          modified: 0,
          size: 0,
        }),
      )
      const graph = new LGraph()
      graph.add(new LGraphNode('existing'))
      workflow.adoptGraph(graph)
      useWorkflowStore().attachWorkflow(workflow)
      Reflect.set(app, 'rootGraphInternal', graph)
      graphsAwaitingNodeTypes.add(graph)
      onTestFinished(() => {
        graphsAwaitingNodeTypes.delete(graph)
      })
      graph.onConfigure = () => {
        const [node] = graph.nodes
        assert(node)
        node.onResize = () => {
          throw new Error('node resize failed')
        }
      }
      const data = zComfyWorkflow.parse({
        ...createWorkflowGraphData(),
        nodes: [
          {
            id: 2,
            type: 'test/ReloadNode',
            pos: [0, 0],
            size: [100, 100],
            flags: {},
            order: 0,
            mode: 0,
            properties: {},
          },
        ],
      })

      await expect(
        app.loadGraphData(data, true, false, workflow),
      ).rejects.toThrow('node resize failed')

      expect(graph.nodes.map((node) => node.title)).toEqual(['existing'])
      expect(graphsAwaitingNodeTypes.has(graph)).toBe(true)
    })

    it.for([
      {
        failingStep: 'configure',
        workflowState: 'active',
        isActive: true,
        failWith: (error: Error) => {
          vi.spyOn(LGraph.prototype, 'configure').mockImplementationOnce(() => {
            throw error
          })
        },
      },
      {
        failingStep: 'beforeConfigureGraph',
        workflowState: 'inactive',
        isActive: false,
        failWith: (error: Error) => {
          vi.when(mockExtensionService.invokeExtensionsAsync)
            .calledWith(
              'beforeConfigureGraph',
              expect.anything(),
              expect.anything(),
              expect.anything(),
            )
            .thenRejectOnce(error)
        },
      },
    ])(
      'keeps the canvas on the owned graph of an $workflowState workflow when a forced reload fails in $failingStep',
      async ({ isActive, failWith }) => {
        app.canvasElRef.value = document.createElement('canvas')
        const workflow = markLoaded(
          new ComfyWorkflow({
            path: 'workflows/owned.json',
            modified: 0,
            size: 0,
          }),
        )
        const graph = createTestRootGraph()
        graph.add(new LGraphNode('existing'))
        workflow.adoptGraph(graph)
        useWorkflowStore().attachWorkflow(workflow)
        Reflect.set(app, 'rootGraphInternal', graph)
        vi.mocked(useWorkflowStore().isActive).mockReturnValue(isActive)
        const error = new Error('bad workflow json')
        failWith(error)

        await expect(
          app.loadGraphData(createWorkflowGraphData(), true, true, workflow),
        ).resolves.toBe(false)

        expect(workflow.graph).toBe(graph)
        expect(app.rootGraph).toBe(graph)
        expect(graph.nodes.map((node) => node.title)).toEqual(['existing'])
        expect(graphsAwaitingNodeTypes.has(graph)).toBe(true)
        expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
          'onGraphLoadError',
          error,
        )
      },
    )

    it('keeps the root graph id across a forced reload of an owned workflow', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      const workflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/owned.json',
          modified: 0,
          size: 0,
        }),
      )
      const id = crypto.randomUUID()
      const data = zComfyWorkflow.parse({ ...createWorkflowGraphData(), id })
      const graph = createTestRootGraph(id)
      graph.add(new LGraphNode('existing'))
      workflow.adoptGraph(graph)
      useWorkflowStore().attachWorkflow(workflow)
      Reflect.set(app, 'rootGraphInternal', graph)

      await expect(
        app.loadGraphData(data, true, true, workflow),
      ).resolves.toBeTruthy()

      expect(app.rootGraph.id).toBe(id)
    })

    it('loads subgraph definitions into the inactive workflow on a non-clean load', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      const workflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/undone.json',
          modified: 0,
          size: 0,
        }),
      )
      const owned = new LGraph()
      workflow.adoptGraph(owned)
      const active = new LGraph()
      Reflect.set(app, 'rootGraphInternal', active)
      const source = createTestRootGraph()
      const subgraph = createTestSubgraph({ rootGraph: source })
      const data = zComfyWorkflow.parse({
        ...createWorkflowGraphData(),
        extra: { marker: 'undone' },
        definitions: { subgraphs: [subgraph.asSerialisable()] },
      })
      const tracker = new ChangeTracker(workflow, data)
      workflow.changeTracker = tracker
      mockExtensionService.invokeExtensionsAsync.mockImplementation(
        async (hook) => {
          if (hook === 'afterConfigureGraph') owned.extra.normalized = true
        },
      )

      await app.loadGraphData(data, false, false, workflow)

      expect(owned.extra).toMatchObject({ marker: 'undone' })
      expect(tracker.activeState.extra).toMatchObject({
        marker: 'undone',
        normalized: true,
      })
      expect(owned.subgraphs.has(subgraph.id)).toBe(true)
      expect(active.subgraphs.has(subgraph.id)).toBe(false)
      expect(app.rootGraph).toBe(active)
    })

    it('describes each workflow load with the nodes of its root graph and subgraphs', async () => {
      const traced = traceWorkflowLoads()
      const nodeType = 'test/workflow-load-counted'
      LiteGraph.registerNodeType(nodeType, class extends LGraphNode {})
      onTestFinished(() => {
        delete LiteGraph.registered_node_types[nodeType]
      })
      app.canvasElRef.value = document.createElement('canvas')
      const workflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/counted.json',
          modified: 0,
          size: 0,
        }),
      )
      workflow.adoptGraph(new LGraph())
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      const subgraph = createTestSubgraph({
        rootGraph: createTestRootGraph(),
        nodeCount: 3,
      })
      const rootNode = (id: number) => ({
        id,
        type: nodeType,
        pos: [0, 0],
        size: [100, 50],
        flags: {},
        order: id,
        mode: 0,
        properties: {},
      })
      const data = zComfyWorkflow.parse({
        ...createWorkflowGraphData(),
        last_node_id: 2,
        nodes: [rootNode(1), rootNode(2)],
        definitions: { subgraphs: [subgraph.asSerialisable()] },
      })
      workflow.changeTracker = new ChangeTracker(workflow, data)

      await app.loadGraphData(data, false, false, workflow)
      await app.loadGraphData(data, true, false, null)

      expect(traced).toEqual([
        { outcome: 'loaded', node_count: 5 },
        { outcome: 'loaded', node_count: 5 },
      ])
    })

    it('hands both configure hooks the restored workflow and its graph during a background restore', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      const workflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/background-restore.json',
          modified: 0,
          size: 0,
        }),
      )
      const owned = new LGraph()
      workflow.adoptGraph(owned)
      Reflect.set(app, 'rootGraphInternal', new LGraph())

      await app.loadGraphData(
        createWorkflowGraphData(),
        false,
        false,
        workflow,
        { restoreHistory: true },
      )

      const target = { graph: owned, workflow, restoreHistory: true }
      expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
        'beforeConfigureGraph',
        expect.anything(),
        [],
        target,
      )
      expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
        'afterConfigureGraph',
        [],
        target,
      )
    })

    it.for([
      {
        failingStep: 'configure',
        failWith: (error: Error) => {
          vi.spyOn(LGraph.prototype, 'configure').mockImplementationOnce(() => {
            throw error
          })
        },
      },
      {
        failingStep: 'beforeConfigureGraph',
        failWith: (error: Error) => {
          vi.when(mockExtensionService.invokeExtensionsAsync)
            .calledWith(
              'beforeConfigureGraph',
              expect.anything(),
              expect.anything(),
              expect.anything(),
            )
            .thenRejectOnce(error)
        },
      },
    ])(
      'notifies onGraphLoadError when a background restore fails in $failingStep',
      async ({ failWith }) => {
        app.canvasElRef.value = document.createElement('canvas')
        const workflow = markLoaded(
          new ComfyWorkflow({
            path: 'workflows/background-failure.json',
            modified: 0,
            size: 0,
          }),
        )
        workflow.adoptGraph(new LGraph())
        Reflect.set(app, 'rootGraphInternal', new LGraph())
        const error = new Error('background restore failed')
        failWith(error)

        await expect(
          app.loadGraphData(createWorkflowGraphData(), false, false, workflow),
        ).resolves.toBe(false)

        expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
          'onGraphLoadError',
          error,
        )
      },
    )

    it('keeps a background graph awaiting node types refreshed while afterConfigureGraph runs', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      const workflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/background-refresh.json',
          modified: 0,
          size: 0,
        }),
      )
      const graph = new LGraph()
      workflow.adoptGraph(graph)
      useWorkflowStore().attachWorkflow(workflow, 0)
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      onTestFinished(() => {
        graphsAwaitingNodeTypes.delete(graph)
      })
      mockExtensionService.invokeExtensionsAsync.mockImplementation(
        async (method: string) => {
          if (method === 'afterConfigureGraph') await app.reloadNodeDefs({})
          return []
        },
      )

      await app.loadGraphData(createWorkflowGraphData(), false, false, workflow)

      expect(graphsAwaitingNodeTypes.has(graph)).toBe(true)
    })

    it('reuses a successfully reconfigured waiting graph on the next workflow switch', async () => {
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      app.canvas = mockCanvas
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(mockCanvas, 'ds', createTestDragAndScale())
      const workflowService = await useRealWorkflowService()
      const workflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/waiting.json',
          modified: 0,
          size: 0,
        }),
      )
      const graph = new LGraph()
      workflow.adoptGraph(graph)
      const data = createWorkflowGraphData()
      const tracker = markRaw(new ChangeTracker(workflow, data))
      workflow.changeTracker = tracker
      graphsAwaitingNodeTypes.add(graph)

      await expect(
        app.loadGraphData(data, false, false, workflow, {
          skipAssetScans: true,
        }),
      ).resolves.toBe(true)
      const configure = vi.spyOn(graph, 'configure')
      const reset = vi.spyOn(tracker, 'reset')

      await expect(workflowService.openWorkflow(workflow)).resolves.toBe(true)

      expect(app.rootGraph).toBe(graph)
      expect(configure).not.toHaveBeenCalled()
      expect(reset).not.toHaveBeenCalled()
    })

    it.for([
      {
        outcome: 'success',
        arrange: (_graph: LGraph) => {},
        expectedResult: true,
      },
      {
        outcome: 'configure-error',
        arrange: (graph: LGraph) => {
          vi.spyOn(graph, 'configure').mockImplementationOnce(() => {
            throw new Error('configure failed')
          })
        },
        expectedResult: false,
      },
      {
        outcome: 'before-configure-error',
        arrange: (_graph: LGraph) => {
          vi.when(mockExtensionService.invokeExtensionsAsync)
            .calledWith(
              'beforeConfigureGraph',
              expect.anything(),
              expect.anything(),
              expect.anything(),
            )
            .thenRejectOnce(new Error('before configure failed'))
        },
        expectedResult: false,
      },
    ])(
      'keeps visible subgraph constructors after a background load: $outcome',
      async ({ arrange, expectedResult }) => {
        const active = new LGraph()
        Reflect.set(app, 'rootGraphInternal', active)
        const definition = createTestSubgraph({
          id: crypto.randomUUID(),
        }).asSerialisable()
        const visibleSubgraph = active.createSubgraph(definition)
        useSubgraphService().registerNewSubgraph(visibleSubgraph, definition)
        const workflow = new ComfyWorkflow({
          path: 'workflows/background.json',
          modified: 0,
          size: 0,
        })
        const owned = new LGraph()
        workflow.adoptGraph(owned)
        arrange(owned)

        const result = await app.loadGraphData(
          zComfyWorkflow.parse({
            ...createWorkflowGraphData(),
            definitions: { subgraphs: [definition] },
          }),
          false,
          false,
          workflow,
        )

        expect(result).toBe(expectedResult)
        const node = LiteGraph.createNode(definition.id)
        assert(node && 'subgraph' in node)
        expect(node.subgraph).toBe(visibleSubgraph)
      },
    )

    it('preserves redo after a background restore containing an uninstalled node and a group without flags', async () => {
      onTestFinished(attachLegacyUI(app))
      const active = new LGraph()
      active.extra = { marker: 'visible' }
      Reflect.set(app, 'rootGraphInternal', active)
      const workflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/missing-node.json',
          modified: 0,
          size: 0,
        }),
      )
      const owned = new LGraph()
      workflow.adoptGraph(owned)
      const data = zComfyWorkflow.parse({
        ...createWorkflowGraphData(),
        groups: [{ title: 'Restored group', bounding: [0, 0, 200, 200] }],
        nodes: [
          {
            id: 1,
            type: 'test/UninstalledBackgroundNode',
            pos: [10, 20],
            size: [100, 100],
            order: 0,
            mode: 0,
            flags: {},
            properties: {},
          },
        ],
      })
      const missingNode = data.nodes[0]
      assert(missingNode)
      Reflect.deleteProperty(missingNode, 'flags')
      const tracker = markRaw(
        new ChangeTracker(workflow, createWorkflowGraphData()),
      )
      workflow.changeTracker = tracker
      tracker.undoQueue.push(createWorkflowGraphData())
      tracker.redoQueue.push(createWorkflowGraphData())

      await expect(
        app.loadGraphData(data, false, false, workflow),
      ).resolves.toBe(true)

      expect.soft(tracker.activeState).toEqual(owned.serialize())
      expect(active.extra).toEqual({ marker: 'visible' })
      expect(app.rootGraph).toBe(active)

      Reflect.set(app, 'rootGraphInternal', owned)
      useWorkflowStore().activeWorkflow = workflow
      tracker.captureCanvasState()

      expect({
        undo: tracker.undoQueue.length,
        redo: tracker.redoQueue.length,
      }).toEqual({ undo: 1, redo: 1 })
    })

    it('refuses a non-clean load into a workflow whose graph was released instead of borrowing the active one', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      const workflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/closed.json',
          modified: 0,
          size: 0,
        }),
      )
      const active = new LGraph()
      Reflect.set(app, 'rootGraphInternal', active)
      const configureActive = vi.spyOn(active, 'configure')

      await expect(
        app.loadGraphData(createWorkflowGraphData(), false, false, workflow),
      ).resolves.toBe(false)

      expect(configureActive).not.toHaveBeenCalled()
      expect(mockExtensionService.invokeExtensionsAsync).not.toHaveBeenCalled()
    })

    it.for([
      {
        releaseHook: 'beforeLoadGraph',
        ownedGraph: (active: LGraph) => active,
        expectedVisibleExtra: {},
      },
      {
        releaseHook: 'beforeConfigureGraph',
        ownedGraph: (_active: LGraph) => new LGraph(),
        expectedVisibleExtra: { marker: 'visible' },
      },
    ])(
      'refuses an undo when its workflow graph is released during $releaseHook',
      async ({ releaseHook, ownedGraph, expectedVisibleExtra }) => {
        app.canvasElRef.value = document.createElement('canvas')
        const workflow = markLoaded(
          new ComfyWorkflow({
            path: 'workflows/closed.json',
            modified: 0,
            size: 0,
          }),
        )
        const active = new LGraph()
        workflow.adoptGraph(ownedGraph(active))
        active.extra = { marker: 'visible' }
        Reflect.set(app, 'rootGraphInternal', active)
        mockExtensionService.invokeExtensionsAsync.mockImplementation(
          async (hook) => {
            if (hook === releaseHook) workflow.releaseGraph()
          },
        )

        await expect(
          app.loadGraphData(createWorkflowGraphData(), false, false, workflow),
        ).resolves.toBe(false)

        expect(active.extra).toEqual(expectedVisibleExtra)
        expect(workflow.graph).toBe(null)
        expect(isGraphLoading(active)).toBe(false)
        expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
          'onGraphLoadError',
          expect.any(Error),
        )
      },
    )

    it('resolves false and notifies onGraphLoadError when a pre-configure step fails', async () => {
      // A failure before `rootGraph.configure` even runs (a `beforeConfigureGraph`
      // extension hook throwing, here) previously skipped both
      // `afterConfigureGraph` and `onGraphLoadError` entirely, rejecting the
      // promise instead and leaking any suppression/loading-state a
      // `beforeLoadGraph` listener had opened for this same load.
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')
      const error = new Error('bad extension')
      let releaseErrorHandling!: () => void
      const errorHandling = new Promise<void>((resolve) => {
        releaseErrorHandling = resolve
      })
      vi.when(mockExtensionService.invokeExtensionsAsync)
        .calledWith(
          'beforeConfigureGraph',
          expect.anything(),
          expect.anything(),
          expect.anything(),
        )
        .thenRejectOnce(error)
      vi.when(mockExtensionService.invokeExtensionsAsync)
        .calledWith('onGraphLoadError', error)
        .thenReturnOnce(errorHandling)
      const load = app.loadGraphData(
        createWorkflowGraphData(),
        false,
        true,
        null,
        { workflowNavigationId: 9 },
      )
      try {
        await vi.waitFor(() =>
          expect(
            mockExtensionService.invokeExtensionsAsync,
          ).toHaveBeenCalledWith('onGraphLoadError', error),
        )
        expect(isGraphLoading(app.rootGraph)).toBe(true)
      } finally {
        releaseErrorHandling()
        await load
      }
      await expect(load).resolves.toBe(false)
      expect(isGraphLoading(app.rootGraph)).toBe(false)

      expect(showDialog).toHaveBeenCalledOnce()
      expect(useSubgraphNavigationStore().updateHash).toHaveBeenCalledWith(
        'workflow-load',
        9,
      )
      expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
        'onGraphLoadError',
        expect.objectContaining({ message: 'bad extension' }),
      )
      expect(
        mockExtensionService.invokeExtensionsAsync,
      ).not.toHaveBeenCalledWith(
        'afterConfigureGraph',
        expect.anything(),
        expect.anything(),
      )
    })

    it('does not configure or activate a graph whose load stopped being current during beforeConfigureGraph', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      let current = true
      let releaseHook!: () => void
      const hookHeld = new Promise<void>((resolve) => {
        releaseHook = resolve
      })
      vi.when(mockExtensionService.invokeExtensionsAsync)
        .calledWith(
          'beforeConfigureGraph',
          expect.anything(),
          expect.anything(),
          expect.anything(),
        )
        .thenReturnOnce(hookHeld)
      const load = app.loadGraphData(
        { ...createWorkflowGraphData(), extra: { loadedFrom: 'superseded' } },
        false,
        true,
        null,
        { isCurrent: () => current, workflowNavigationId: 9 },
      )
      await vi.waitFor(() =>
        expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
          'beforeConfigureGraph',
          expect.anything(),
          expect.anything(),
          expect.anything(),
        ),
      )
      current = false
      releaseHook()

      await expect(load).resolves.toBe(false)
      expect(app.rootGraph.extra.loadedFrom).toBeUndefined()
      expect(mockWorkflowService.afterLoadNewGraph).not.toHaveBeenCalled()
      expect(isGraphLoading(app.rootGraph)).toBe(false)
      expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
        'onGraphLoadError',
        expect.objectContaining({ name: 'AbortError' }),
      )
      expect(
        mockExtensionService.invokeExtensionsAsync,
      ).not.toHaveBeenCalledWith(
        'afterConfigureGraph',
        expect.anything(),
        expect.anything(),
      )
    })

    it('does not activate a graph whose load stopped being current during afterConfigureGraph', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      let current = true
      let releaseHook!: () => void
      const hookHeld = new Promise<void>((resolve) => {
        releaseHook = resolve
      })
      vi.when(mockExtensionService.invokeExtensionsAsync)
        .calledWith('afterConfigureGraph', expect.anything(), expect.anything())
        .thenReturnOnce(hookHeld)
      const load = app.loadGraphData(
        createWorkflowGraphData(),
        false,
        true,
        null,
        {
          isCurrent: () => current,
          workflowNavigationId: 9,
        },
      )
      await vi.waitFor(() =>
        expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
          'afterConfigureGraph',
          expect.anything(),
          expect.anything(),
        ),
      )
      current = false
      releaseHook()

      await expect(load).resolves.toBe(false)
      expect(mockWorkflowService.afterLoadNewGraph).not.toHaveBeenCalled()
      expect(isGraphLoading(app.rootGraph)).toBe(false)
      expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
        'onGraphLoadError',
        expect.objectContaining({ name: 'AbortError' }),
      )
    })

    describe('a load that resolves its graph when it reaches the front of the queue', () => {
      function holdFirstLoad() {
        let release = () => {}
        const held = new Promise<void>((resolve) => {
          release = resolve
        })
        let calls = 0
        vi.mocked(
          mockExtensionService.invokeExtensionsAsync,
        ).mockImplementation(async (hook: string) => {
          if (hook === 'beforeLoadGraph' && calls++ === 0) await held
        })
        const first = app.loadGraphData(
          createWorkflowGraphData(),
          false,
          true,
          null,
          { skipAssetScans: true },
        )
        return { first, release: () => release() }
      }

      beforeEach(() => {
        app.canvasElRef.value = document.createElement('canvas')
        Reflect.set(app, 'rootGraphInternal', new LGraph())
      })

      it('loads the graph produced at its turn, not the one it was queued with', async () => {
        const { first, release } = holdFirstLoad()
        let current = { ...createWorkflowGraphData(), extra: { at: 'queued' } }
        const reload = app.loadGraphData(current, false, true, null, {
          skipAssetScans: true,
          resolveGraphData: () => current,
        })
        current = { ...createWorkflowGraphData(), extra: { at: 'its turn' } }

        release()
        await first
        await reload

        expect(app.rootGraph.extra.at).toBe('its turn')
      })

      it('loads an edit made while its own beforeLoadGraph hooks ran', async () => {
        let release = () => {}
        const hookHeld = new Promise<void>((resolve) => {
          release = resolve
        })
        vi.mocked(
          mockExtensionService.invokeExtensionsAsync,
        ).mockImplementation(async (hook: string) => {
          if (hook === 'beforeLoadGraph') await hookHeld
        })
        let current = { ...createWorkflowGraphData(), extra: { at: 'queued' } }
        const reload = app.loadGraphData(undefined, false, true, null, {
          skipAssetScans: true,
          isReady: () => true,
          resolveGraphData: () => current,
        })
        await vi.waitFor(() =>
          expect(
            mockExtensionService.invokeExtensionsAsync,
          ).toHaveBeenCalledWith('beforeLoadGraph'),
        )
        current = {
          ...createWorkflowGraphData(),
          extra: { at: 'during hooks' },
        }
        release()
        await reload

        expect(app.rootGraph.extra.at).toBe('during hooks')
      })

      it('resolves its graph after the beforeLoadGraph hooks, and skips if no longer ready', async () => {
        let release = () => {}
        const hookHeld = new Promise<void>((resolve) => {
          release = resolve
        })
        vi.mocked(
          mockExtensionService.invokeExtensionsAsync,
        ).mockImplementation(async (hook: string) => {
          if (hook === 'beforeLoadGraph') await hookHeld
        })
        let ready = true
        const resolveGraphData = vi.fn(() => createWorkflowGraphData())
        const reload = app.loadGraphData(undefined, false, true, null, {
          skipAssetScans: true,
          isReady: () => ready,
          resolveGraphData,
        })
        await vi.waitFor(() =>
          expect(
            mockExtensionService.invokeExtensionsAsync,
          ).toHaveBeenCalledWith('beforeLoadGraph'),
        )
        ready = false
        release()

        await expect(reload).resolves.toBe(false)
        expect(resolveGraphData).not.toHaveBeenCalled()
        expect(mockWorkflowService.beforeLoadNewGraph).not.toHaveBeenCalled()
        expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
          'onGraphLoadError',
          expect.objectContaining({ name: 'AbortError' }),
        )
      })

      it('skips without touching the canvas when it is not ready at its turn', async () => {
        const { first, release } = holdFirstLoad()
        let ready = true
        const reload = app.loadGraphData(
          createWorkflowGraphData(),
          false,
          true,
          null,
          { skipAssetScans: true, isReady: () => ready },
        )
        ready = false

        release()
        await first

        await expect(reload).resolves.toBe(false)
        expect(mockWorkflowService.beforeLoadNewGraph).toHaveBeenCalledOnce()
        expect(
          vi
            .mocked(mockExtensionService.invokeExtensionsAsync)
            .mock.calls.filter(([hook]) => hook === 'beforeLoadGraph'),
        ).toHaveLength(1)
      })

      it('skips instead of loading the default workflow when the resolver has nothing to load', async () => {
        const { first, release } = holdFirstLoad()
        const reload = app.loadGraphData(
          createWorkflowGraphData(),
          false,
          true,
          null,
          { skipAssetScans: true, resolveGraphData: () => undefined },
        )

        release()
        await first

        await expect(reload).resolves.toBe(false)
        expect(mockWorkflowService.beforeLoadNewGraph).toHaveBeenCalledOnce()
      })
    })

    it('leaves the canvas untouched for a load that stopped being current while it waited its turn', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      app.rootGraph.extra.loadedFrom = 'newer'

      const load = app.loadGraphData(
        createWorkflowGraphData(),
        true,
        true,
        null,
        { isCurrent: () => false },
      )

      await expect(load).resolves.toBe(false)
      expect(app.rootGraph.extra.loadedFrom).toBe('newer')
      expect(mockWorkflowService.beforeLoadNewGraph).not.toHaveBeenCalled()
      expect(
        mockExtensionService.invokeExtensionsAsync,
      ).not.toHaveBeenCalledWith('beforeLoadGraph')
    })

    it('resolves false and notifies onGraphLoadError when the outgoing preflight throws', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')
      mockWorkflowService.beforeLoadNewGraph.mockImplementationOnce(() => {
        throw new Error('outgoing serializer blew up')
      })

      await expect(
        app.loadGraphData(createWorkflowGraphData(), false, true, null, {
          workflowNavigationId: 21,
        }),
      ).resolves.toBe(false)

      expect(showDialog).toHaveBeenCalledOnce()
      expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
        'onGraphLoadError',
        expect.objectContaining({ message: 'outgoing serializer blew up' }),
      )
      expect(isGraphLoading(app.rootGraph)).toBe(false)
      expect(
        mockExtensionService.invokeExtensionsAsync,
      ).not.toHaveBeenCalledWith(
        'afterConfigureGraph',
        expect.anything(),
        expect.anything(),
      )
    })

    it('resolves false and notifies onGraphLoadError when resolving the graph throws', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')

      await expect(
        app.loadGraphData(undefined, false, true, null, {
          workflowNavigationId: 22,
          resolveGraphData: () => {
            throw new Error('snapshot serializer blew up')
          },
        }),
      ).resolves.toBe(false)

      expect(showDialog).toHaveBeenCalledOnce()
      expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
        'onGraphLoadError',
        expect.objectContaining({ message: 'snapshot serializer blew up' }),
      )
      expect(mockWorkflowService.beforeLoadNewGraph).not.toHaveBeenCalled()
      expect(isGraphLoading(app.rootGraph)).toBe(false)
      expect(useSubgraphNavigationStore().updateHash).toHaveBeenCalledWith(
        'workflow-load',
        22,
      )
    })

    it('resolves false and notifies onGraphLoadError when workflow validation rejects', async () => {
      // A failure inside `validateWorkflow` - called well before
      // `beforeConfigureGraph`, let alone `rootGraph.configure` - previously
      // sat outside any try/catch in `loadGraphData` entirely, so it would
      // reject the returned promise instead of resolving false, skipping
      // both `afterConfigureGraph` and `onGraphLoadError` and leaking any
      // suppression/loading-state a `beforeLoadGraph` listener had opened
      // for this same load.
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      useSettingStore().settingValues['Comfy.Validation.Workflows'] = true
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')
      mockValidateWorkflow.mockRejectedValueOnce(
        new Error('workflow validation blew up'),
      )

      await expect(
        app.loadGraphData(createWorkflowGraphData(), false, true, null, {
          workflowNavigationId: 13,
        }),
      ).resolves.toBe(false)

      expect(showDialog).toHaveBeenCalledOnce()
      expect(useSubgraphNavigationStore().updateHash).toHaveBeenCalledWith(
        'workflow-load',
        13,
      )
      expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
        'onGraphLoadError',
        expect.objectContaining({ message: 'workflow validation blew up' }),
      )
      expect(
        mockExtensionService.invokeExtensionsAsync,
      ).not.toHaveBeenCalledWith(
        'afterConfigureGraph',
        expect.anything(),
        expect.anything(),
      )

      // A second, successful load proves the depth counter this rejection
      // could otherwise have leaked open (see agentPanel.ts) is actually
      // closed: a subsequent load starts and completes normally.
      await expect(
        app.loadGraphData(createWorkflowGraphData(), false, true, null, {
          workflowNavigationId: 14,
        }),
      ).resolves.toBe(true)
      expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
        'afterConfigureGraph',
        expect.anything(),
        expect.anything(),
      )
    })

    it('applies load-time widget fixups as load provenance, not local edits', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      class KSampler extends LGraphNode {
        constructor(title = 'KSampler') {
          super(title)
          this.addWidget('combo', 'sampler_name', 'euler', () => {}, {
            values: ['euler'],
          })
          this.serialize_widgets = true
        }
      }
      LiteGraph.registerNodeType('KSampler', KSampler)
      const intents: GraphIntentEvent[] = []
      const unsubscribe = onGraphIntent((event) => {
        if (event.type === 'set_widget') intents.push(event)
      })

      try {
        await app.loadGraphData(
          {
            ...createWorkflowGraphData(),
            last_node_id: 1,
            nodes: [
              {
                id: 1,
                type: 'KSampler',
                pos: [0, 0],
                size: [200, 100],
                flags: {},
                order: 0,
                mode: 0,
                properties: {},
                widgets_values: ['sample_euler'],
              },
            ],
          },
          false,
        )
      } finally {
        unsubscribe()
        LiteGraph.unregisterNodeType('KSampler')
      }

      expect(app.rootGraph.getNodeById(toNodeId(1))?.widgets?.[0]?.value).toBe(
        'euler',
      )
      expect(intents.map(({ source }) => source)).not.toContain('local')
      expect(intents).toContainEqual(
        expect.objectContaining({
          source: 'load',
          name: 'sampler_name',
          value: 'euler',
          previous: 'sample_euler',
        }),
      )
    })

    it("keeps the default workflow's model selection when the server does not list it", async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      class VAELoader extends LGraphNode {
        constructor(title = 'VAELoader') {
          super(title)
          this.addWidget('combo', 'vae_name', 'taesd', () => {}, {
            values: ['pixel_space', 'taesd'],
          })
          this.serialize_widgets = true
        }
      }
      LiteGraph.registerNodeType('VAELoader', VAELoader)
      vi.mocked(getDefaultWorkflow).mockReturnValueOnce({
        ...createWorkflowGraphData(),
        last_node_id: 1,
        nodes: [
          {
            id: 1,
            type: 'VAELoader',
            pos: [0, 0],
            size: [200, 100],
            flags: {},
            order: 0,
            mode: 0,
            properties: {},
            widgets_values: ['ae.safetensors'],
          },
        ],
      })

      try {
        await app.loadGraphData()
      } finally {
        LiteGraph.unregisterNodeType('VAELoader')
      }

      expect(app.rootGraph.getNodeById(toNodeId(1))?.widgets?.[0]?.value).toBe(
        'ae.safetensors',
      )
    })

    it('replaces a default workflow option the server does not offer when it is not a model file', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      class KSampler extends LGraphNode {
        constructor(title = 'KSampler') {
          super(title)
          this.addWidget('combo', 'sampler_name', 'dpm_2', () => {}, {
            values: ['euler', 'dpm_2'],
          })
          this.serialize_widgets = true
        }
      }
      LiteGraph.registerNodeType('KSampler', KSampler)
      vi.mocked(getDefaultWorkflow).mockReturnValueOnce({
        ...createWorkflowGraphData(),
        last_node_id: 1,
        nodes: [
          {
            id: 1,
            type: 'KSampler',
            pos: [0, 0],
            size: [200, 100],
            flags: {},
            order: 0,
            mode: 0,
            properties: {},
            widgets_values: ['res_multistep'],
          },
        ],
      })

      try {
        await app.loadGraphData()
      } finally {
        LiteGraph.unregisterNodeType('KSampler')
      }

      expect(app.rootGraph.getNodeById(toNodeId(1))?.widgets?.[0]?.value).toBe(
        'euler',
      )
    })

    it('applies synchronous afterConfigureGraph widget writes as load provenance', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      class KSampler extends LGraphNode {
        constructor(title = 'KSampler') {
          super(title)
          this.addWidget('number', 'steps', 20, () => {})
          this.serialize_widgets = true
        }
      }
      LiteGraph.registerNodeType('KSampler', KSampler)
      const intents: GraphIntentEvent[] = []
      const unsubscribe = onGraphIntent((event) => {
        if (event.type === 'set_widget') intents.push(event)
      })
      mockExtensionService.invokeExtensionsAsync.mockImplementation(
        async (hook) => {
          if (hook !== 'afterConfigureGraph') return
          const steps = app.rootGraph
            .findNodesByType('KSampler')[0]
            ?.widgets?.find((widget) => widget.name === 'steps')
          if (steps) steps.value = 47
        },
      )

      try {
        await app.loadGraphData(
          {
            ...createWorkflowGraphData(),
            last_node_id: 1,
            nodes: [
              {
                id: 1,
                type: 'KSampler',
                pos: [0, 0],
                size: [200, 100],
                flags: {},
                order: 0,
                mode: 0,
                properties: {},
                widgets_values: [20],
              },
            ],
          },
          false,
        )
      } finally {
        unsubscribe()
        LiteGraph.unregisterNodeType('KSampler')
      }

      expect(app.rootGraph.getNodeById(toNodeId(1))?.widgets?.[0]?.value).toBe(
        47,
      )
      expect(intents).toContainEqual(
        expect.objectContaining({
          source: 'load',
          name: 'steps',
          value: 47,
          previous: 20,
        }),
      )
      expect(intents.map(({ source }) => source)).not.toContain('local')
    })

    it('notifies extensions once on each side of a graph load, in order', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())

      await app.loadGraphData(createWorkflowGraphData(), false)

      const loadHookCalls =
        mockExtensionService.invokeExtensionsAsync.mock.calls
          .map(([hook]) => hook)
          .filter((hook) =>
            [
              'beforeLoadGraph',
              'beforeConfigureGraph',
              'afterConfigureGraph',
              'afterLoadGraph',
            ].includes(hook),
          )
      expect(loadHookCalls).toEqual([
        'beforeLoadGraph',
        'beforeConfigureGraph',
        'afterConfigureGraph',
        'afterLoadGraph',
      ])
    })

    it('forwards an activation throw to onGraphLoadError instead of rethrowing when another root graph replaced the load', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      mockWorkflowService.afterLoadNewGraph.mockImplementation(async () => {
        Reflect.set(app, 'rootGraphInternal', new LGraph())
        throw new DOMException('Workflow load was replaced', 'AbortError')
      })

      await expect(
        app.loadGraphData(createWorkflowGraphData(), false),
      ).resolves.toBeUndefined()

      const terminalHooks =
        mockExtensionService.invokeExtensionsAsync.mock.calls
          .map(([hook]) => hook)
          .filter(
            (hook) => hook === 'afterLoadGraph' || hook === 'onGraphLoadError',
          )
      expect(terminalHooks).toEqual(['onGraphLoadError'])
      expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
        'onGraphLoadError',
        expect.objectContaining({ name: 'AbortError' }),
      )
    })

    it('does not assign a newer workflow graph to an Undo load waiting after configuration', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      const active = new LGraph()
      Reflect.set(app, 'rootGraphInternal', active)
      const firstWorkflow = new ComfyWorkflow({
        path: 'workflows/undo.json',
        modified: 0,
        size: 0,
      })
      firstWorkflow.adoptGraph(new LGraph())
      const saved = createWorkflowGraphData()
      saved.extra = { marker: 'saved' }
      const changed = structuredClone(saved)
      changed.extra = { marker: 'changed' }
      const firstTracker = new ChangeTracker(firstWorkflow, saved)
      firstTracker.activeState = changed
      firstTracker._restoringState = true
      firstWorkflow.changeTracker = firstTracker
      const secondWorkflow = new ComfyWorkflow({
        path: 'workflows/other.json',
        modified: 0,
        size: 0,
      })
      secondWorkflow.adoptGraph(active)
      const other = createWorkflowGraphData()
      other.extra = { marker: 'other' }
      const secondTracker = new ChangeTracker(secondWorkflow, other)
      secondWorkflow.changeTracker = secondTracker
      mockWorkflowService.afterLoadNewGraph.mockImplementation(
        async ({ value: workflow, workflowData: state }) => {
          assert(workflow instanceof ComfyWorkflow)
          workflow.changeTracker?.reset(state)
        },
      )
      let releasePending!: () => void
      const pending = new Promise<void>((resolve) => {
        releasePending = resolve
      })
      vi.when(mockExtensionService.invokeExtensionsAsync)
        .calledWith('afterConfigureGraph', expect.anything(), expect.anything())
        .thenReturnOnce(pending)

      const undoLoad = app.loadGraphData(saved, false, false, firstWorkflow, {
        skipAssetScans: true,
      })
      await vi.waitFor(() =>
        expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
          'afterConfigureGraph',
          expect.anything(),
          expect.anything(),
        ),
      )
      const newerLoad = app.loadGraphData(other, false, false, secondWorkflow, {
        skipAssetScans: true,
      })
      releasePending()
      await expect(undoLoad).resolves.toBeTruthy()
      await expect(newerLoad).resolves.toBeTruthy()

      expect(firstTracker.activeState.extra).toMatchObject({ marker: 'saved' })
      expect(firstTracker.initialState.extra).toMatchObject({ marker: 'saved' })
      expect(secondTracker.activeState.extra).toMatchObject({ marker: 'other' })
      expect(app.rootGraph.extra).toMatchObject({ marker: 'other' })
    })

    it.for(['activation', 'tracker restoration', 'afterLoadGraph'] as const)(
      'finishes an older restore paused during %s before the newer workflow loads',
      async (pauseAt) => {
        app.canvasElRef.value = document.createElement('canvas')
        const graph = new LGraph()
        Reflect.set(app, 'rootGraphInternal', graph)
        Reflect.set(mockCanvas, 'ds', { scale: 1, offset: [0, 0] })
        await useRealWorkflowService()
        const workflowStore = useWorkflowStore()
        vi.mocked(workflowStore.openWorkflow).mockRestore()
        vi.mocked(workflowStore.isActive).mockRestore()

        const saved = createWorkflowGraphData()
        saved.extra = { marker: 'saved' }
        const changed = structuredClone(saved)
        changed.extra = { marker: 'changed' }
        const firstWorkflow = markLoaded(
          new ComfyWorkflow({
            path: 'workflows/undo.json',
            modified: 0,
            size: 0,
          }),
        )
        firstWorkflow.adoptGraph(graph)
        const firstTracker = markRaw(new ChangeTracker(firstWorkflow, saved))
        firstTracker.activeState = changed
        firstTracker._restoringState = true
        firstWorkflow.changeTracker = firstTracker
        const other = createWorkflowGraphData()
        other.extra = { marker: 'other' }
        const secondWorkflow = markLoaded(
          new ComfyWorkflow({
            path: 'workflows/other.json',
            modified: 0,
            size: 0,
          }),
        )
        const secondGraph = new LGraph()
        secondWorkflow.adoptGraph(secondGraph)
        const secondTracker = markRaw(new ChangeTracker(secondWorkflow, other))
        secondWorkflow.changeTracker = secondTracker
        let releasePause!: () => void
        const pause = new Promise<void>((resolve) => {
          releasePause = resolve
        })
        let reachedPause = false
        if (pauseAt === 'activation') {
          vi.spyOn(firstWorkflow, 'load').mockImplementationOnce(async () => {
            reachedPause = true
            await pause
            return firstWorkflow
          })
        } else if (pauseAt === 'tracker restoration') {
          const openWorkflow = vi
            .mocked(workflowStore.openWorkflow)
            .getMockImplementation()
          assert(openWorkflow)
          vi.mocked(workflowStore.openWorkflow).mockImplementation(
            async (workflow) => {
              const loaded = await openWorkflow(workflow)
              if (workflow.path === firstWorkflow.path) {
                reachedPause = true
                await pause
              }
              return loaded
            },
          )
        } else {
          mockExtensionService.invokeExtensionsAsync.mockImplementation(
            async (hook) => {
              if (hook === 'afterLoadGraph' && !reachedPause) {
                reachedPause = true
                await pause
              }
            },
          )
        }

        const olderLoad = app.loadGraphData(
          saved,
          false,
          false,
          firstWorkflow,
          {
            skipAssetScans: true,
          },
        )
        await vi.waitFor(() => expect(reachedPause).toBe(true))
        const newerLoad = app.loadGraphData(
          other,
          true,
          false,
          secondWorkflow,
          {
            skipAssetScans: true,
          },
        )
        releasePause()
        await expect(olderLoad).resolves.toBeTruthy()
        await expect(newerLoad).resolves.toBeTruthy()

        expect(workflowStore.activeWorkflow?.path).toBe(secondWorkflow.path)
        expect(workflowStore.activeWorkflow?.changeTracker).toBe(secondTracker)
        expect(secondTracker.activeState.extra).toMatchObject({
          marker: 'other',
        })
        expect(secondTracker.initialState.extra).toMatchObject({
          marker: 'other',
        })
        expect(firstTracker.initialState).toEqual(saved)
        expect(firstTracker.activeState.extra).toMatchObject({
          marker: 'saved',
        })
        expect(secondGraph.extra).toMatchObject({ marker: 'other' })
        expect(isGraphLoading(app.rootGraph)).toBe(false)
      },
    )

    it.for([
      { first: 'undo', second: 'switch', expectedBeforeLoadCalls: 2 },
      { first: 'switch', second: 'undo', expectedBeforeLoadCalls: 1 },
    ] as const)(
      'keeps the switched-to tab active with $first queued before $second',
      async ({ first, second, expectedBeforeLoadCalls }) => {
        const undoneGraph = new LGraph()
        const switchedGraph = new LGraph()
        Reflect.set(app, 'rootGraphInternal', undoneGraph)
        app.canvas = mockCanvas
        Reflect.set(mockCanvas, 'ds', { scale: 1, offset: [0, 0] })
        const workflowService = await useRealWorkflowService()
        const workflowStore = useWorkflowStore()
        vi.mocked(workflowStore.openWorkflow).mockRestore()
        vi.mocked(workflowStore.isActive).mockRestore()

        const saved = zComfyWorkflow.parse({
          ...createWorkflowGraphData(),
          extra: { marker: 'saved' },
        })
        const changed = structuredClone(saved)
        changed.extra = { marker: 'changed' }
        const undone = markLoaded(
          new ComfyWorkflow({
            path: 'workflows/undone.json',
            modified: 0,
            size: 0,
          }),
        )
        undone.adoptGraph(undoneGraph)
        const undoneTracker = markRaw(new ChangeTracker(undone, saved))
        undoneTracker.activeState = changed
        undoneTracker._restoringState = true
        undone.changeTracker = undoneTracker
        const switched = markLoaded(
          new ComfyWorkflow({
            path: 'workflows/switched.json',
            modified: 0,
            size: 0,
          }),
        )
        switched.adoptGraph(switchedGraph)
        switched.changeTracker = markRaw(
          new ChangeTracker(switched, createWorkflowGraphData()),
        )
        workflowStore.attachWorkflow(undone, 0)
        workflowStore.attachWorkflow(switched, 1)
        workflowStore.activeWorkflow = undone
        const outputs = useNodeOutputStore()
        outputs.setNodePreviewsByNodeId(toNodeId(7), ['blob:switched-preview'])
        outputs.stashPreviewsForWorkflow(switched.path)
        let releasePause!: () => void
        const pause = new Promise<void>((resolve) => {
          releasePause = resolve
        })
        let reachedPause = false
        mockExtensionService.invokeExtensionsAsync.mockImplementation(
          async (hook) => {
            if (hook === 'beforeLoadGraph' && !reachedPause) {
              reachedPause = true
              await pause
            }
          },
        )

        const operations = {
          undo: () =>
            app.loadGraphData(saved, false, false, undone, {
              skipAssetScans: true,
            }),
          switch: () => workflowService.openWorkflow(switched),
        }
        const firstLoad = operations[first]()
        await vi.waitFor(() => expect(reachedPause).toBe(true))
        const secondLoad = operations[second]()
        releasePause()
        await expect(firstLoad).resolves.toBeTruthy()
        await expect(secondLoad).resolves.toBeTruthy()

        expect(
          mockExtensionService.invokeExtensionsAsync.mock.calls.filter(
            ([hook]) => hook === 'beforeLoadGraph',
          ),
        ).toHaveLength(expectedBeforeLoadCalls)
        expect(workflowStore.activeWorkflow).toMatchObject({
          path: switched.path,
        })
        expect(app.rootGraph).toBe(switchedGraph)
        expect(outputs.nodePreviewImages).toEqual({
          '7': ['blob:switched-preview'],
        })
        expect(undoneGraph.extra).toMatchObject({ marker: 'saved' })
        expect(undoneTracker.activeState.extra).toMatchObject({
          marker: 'saved',
        })
      },
    )

    it('keeps the switched-to tab active when a live tab switch follows an undo paused in beforeLoadGraph', async () => {
      const undoneGraph = new LGraph()
      const switchedGraph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', undoneGraph)
      app.canvas = mockCanvas
      Reflect.set(mockCanvas, 'ds', { scale: 1, offset: [0, 0] })
      const workflowService = await useRealWorkflowService()
      const workflowStore = useWorkflowStore()
      vi.mocked(workflowStore.openWorkflow).mockRestore()
      vi.mocked(workflowStore.isActive).mockRestore()

      const saved = createWorkflowGraphData()
      saved.extra = { marker: 'saved' }
      const changed = structuredClone(saved)
      changed.extra = { marker: 'changed' }
      const undone = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/undone.json',
          modified: 0,
          size: 0,
        }),
      )
      undone.adoptGraph(undoneGraph)
      const undoneTracker = markRaw(new ChangeTracker(undone, saved))
      undoneTracker.activeState = changed
      undoneTracker._restoringState = true
      undone.changeTracker = undoneTracker
      const switched = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/switched.json',
          modified: 0,
          size: 0,
        }),
      )
      switched.adoptGraph(switchedGraph)
      switched.changeTracker = markRaw(
        new ChangeTracker(switched, createWorkflowGraphData()),
      )
      workflowStore.attachWorkflow(undone, 0)
      workflowStore.attachWorkflow(switched, 1)
      workflowStore.activeWorkflow = undone
      let releasePause!: () => void
      const pause = new Promise<void>((resolve) => {
        releasePause = resolve
      })
      let reachedPause = false
      mockExtensionService.invokeExtensionsAsync.mockImplementation(
        async (hook) => {
          if (hook === 'beforeLoadGraph' && !reachedPause) {
            reachedPause = true
            await pause
          }
        },
      )

      const undoLoad = app.loadGraphData(saved, false, false, undone, {
        skipAssetScans: true,
      })
      await vi.waitFor(() => expect(reachedPause).toBe(true))
      const tabSwitch = workflowService.openWorkflow(switched)
      releasePause()
      await expect(undoLoad).resolves.toBeTruthy()
      await expect(tabSwitch).resolves.toBe(true)

      expect(workflowStore.activeWorkflow).toMatchObject({
        path: switched.path,
      })
      expect(app.rootGraph).toBe(switchedGraph)
      expect(undoneGraph.extra).toMatchObject({ marker: 'saved' })
      expect(undoneTracker.activeState.extra).toMatchObject({
        marker: 'saved',
      })
    })

    it('does not assign a cleared canvas to Undo while the newer workflow is still preparing', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      const graph = new LGraph()
      graph.add(new LGraphNode('outgoing'))
      Reflect.set(app, 'rootGraphInternal', graph)
      const outgoing = new ComfyWorkflow({
        path: 'workflows/outgoing.json',
        modified: 0,
        size: 0,
      })
      const outgoingState = structuredClone(
        graph.serialize(),
      ) as ComfyWorkflowJSON
      const tracker = markRaw(new ChangeTracker(outgoing, outgoingState))
      const loadedOutgoing = markLoaded(outgoing)
      loadedOutgoing.changeTracker = tracker
      useWorkflowStore().activeWorkflow = loadedOutgoing
      mockExtensionService.invokeExtensionsAsync.mockImplementation(
        async (hook) => {
          if (hook === 'beforeConfigureGraph') tracker.captureCanvasState()
        },
      )

      await app.loadGraphData(createWorkflowGraphData(), true)

      expect(tracker.activeState).toEqual(outgoingState)
      expect(tracker.undoQueue).toHaveLength(0)
    })

    it('allows capture while the loaded workflow resource scans are pending', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      let releaseModels!: () => void
      const modelsPending = new Promise<void>((resolve) => {
        releaseModels = resolve
      })
      vi.mocked(runMissingModelPipeline).mockImplementationOnce(async () => {
        await modelsPending
        return {
          missingModels: [],
          confirmedCandidates: [],
          surfaced: Promise.resolve(),
        }
      })
      const load = app.loadGraphData(createWorkflowGraphData(), false, false)
      try {
        await vi.waitFor(() =>
          expect(runMissingModelPipeline).toHaveBeenCalledOnce(),
        )

        expect(isGraphLoading(app.rootGraph)).toBe(false)
      } finally {
        releaseModels()
        await load
      }
    })

    it('holds a missing model re-check queued by a finished download until the load has scanned its graph', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const viewedWorkflow = new ComfyWorkflow({
        path: 'workflows/viewed.json',
        modified: 0,
        size: 0,
      })
      viewedWorkflow.adoptGraph(graph)
      useWorkflowStore().activeWorkflow = markLoaded(viewedWorkflow)
      showGraphOnCanvas(graph)
      const missingModelStore = useMissingModelStore()
      const recheck = vi
        .spyOn(missingModelStore, 'refreshMissingModels')
        .mockResolvedValue(undefined)
      const progressListeners: ((progress: ComfyDownloadProgress) => void)[] =
        []
      window.__comfyDesktop2 = {
        isRemote: () => false,
        downloadModel: async () => true,
        onDownloadProgress: (listener) => {
          progressListeners.push(listener)
          return () => {}
        },
      }
      missingModelStore.setMissingModels(toRootGraphId(graph.id), [
        fromPartial<MissingModelCandidate>({
          name: 'model.safetensors',
          directory: 'checkpoints',
          isMissing: true,
        }),
      ])
      const stopTracking = useMissingModelDownloadStore().startTracking()
      missingModelStore.isRefreshingMissingModels = true
      for (const listener of progressListeners) {
        listener({
          id: 'job-1',
          url: 'https://huggingface.co/comfy/test/resolve/main/model.safetensors',
          filename: 'model.safetensors',
          directory: 'checkpoints',
          progress: 1,
          status: 'completed',
        })
      }
      await nextTick()
      let finishScan!: () => void
      let scanStarted!: () => void
      const loadScanning = new Promise<void>((resolve) => {
        scanStarted = resolve
      })
      vi.mocked(runMissingModelPipeline).mockImplementationOnce(async () => {
        scanStarted()
        await new Promise<void>((resolve) => {
          finishScan = resolve
        })
        return {
          missingModels: [],
          confirmedCandidates: [],
          surfaced: Promise.resolve(),
        }
      })
      try {
        const load = app.loadGraphData(createWorkflowGraphData(), false, false)
        missingModelStore.isRefreshingMissingModels = false
        await loadScanning
        await nextTick()

        expect(recheck).not.toHaveBeenCalled()

        finishScan()
        await load
        await vi.waitFor(() => expect(recheck).toHaveBeenCalledOnce())
      } finally {
        stopTracking()
        delete window.__comfyDesktop2
      }
    })

    it('lets a queued root graph switch run ahead of pending asset scans and drops their warnings', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      let releaseModels!: () => void
      const modelsPending = new Promise<void>((resolve) => {
        releaseModels = resolve
      })
      vi.mocked(runMissingModelPipeline).mockImplementationOnce(async () => {
        await modelsPending
        return {
          missingModels: [],
          confirmedCandidates: [],
          surfaced: Promise.resolve(),
        }
      })
      const load = app.loadGraphData(createWorkflowGraphData(), false, false)
      await vi.waitFor(() =>
        expect(runMissingModelPipeline).toHaveBeenCalledOnce(),
      )
      const switched = app.enqueueGraphLoad(async () => {
        app.activateRootGraph(new LGraph())
        return 'switched'
      })
      try {
        await expect(switched).resolves.toBe('switched')
      } finally {
        releaseModels()
        await load
      }

      expect(mockWorkflowService.showPendingWarnings).not.toHaveBeenCalled()
    })

    it('tells the warnings how a loaded workflow was opened', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())

      await app.loadGraphData(createWorkflowGraphData(), false, false, null, {
        opening: 'reopened',
      })

      expect(mockWorkflowService.showPendingWarnings).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({ opening: 'reopened' }),
      )
    })

    it('keeps a configured load when the next queued configure fails without clearing it', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      const graph = createWorkflowGraphData()
      graph.extra = { marker: 'configured' }
      let releaseFirst!: () => void
      const firstPending = new Promise<void>((resolve) => {
        releaseFirst = resolve
      })
      vi.when(mockExtensionService.invokeExtensionsAsync)
        .calledWith('afterConfigureGraph', expect.anything(), expect.anything())
        .thenReturnOnce(firstPending)
      const firstLoad = app.loadGraphData(graph, false, false, null, {
        skipAssetScans: true,
      })
      await vi.waitFor(() =>
        expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
          'afterConfigureGraph',
          expect.anything(),
          expect.anything(),
        ),
      )
      vi.spyOn(app.rootGraph, 'configure').mockImplementationOnce(() => {
        throw new Error('Configuration failed before clearing')
      })
      const failedLoad = app.loadGraphData(
        createWorkflowGraphData(),
        false,
        false,
        null,
        { skipAssetScans: true },
      )
      releaseFirst()

      await expect(firstLoad).resolves.toBeTruthy()
      await expect(failedLoad).resolves.toBe(false)
      expect(app.rootGraph.extra).toMatchObject({ marker: 'configured' })
    })

    it('lets an older valid load commit when its queued replacement fails', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      let releaseOlderLoad!: () => void
      const olderLoadBlocked = new Promise<void>((resolve) => {
        releaseOlderLoad = resolve
      })
      vi.when(mockExtensionService.invokeExtensionsAsync)
        .calledWith('beforeLoadGraph')
        .thenReturnOnce(olderLoadBlocked)
      const older = createWorkflowGraphData()
      older.extra = { marker: 'older' }
      const newer = createWorkflowGraphData()
      newer.extra = { marker: 'newer' }
      vi.when(mockExtensionService.invokeExtensionsAsync)
        .calledWith(
          'beforeConfigureGraph',
          expect.objectContaining({ extra: { marker: 'newer' } }),
          expect.anything(),
          expect.anything(),
        )
        .thenReject(new Error('newer load failed'))

      const olderLoad = app.loadGraphData(older, false)
      const newerLoad = app.loadGraphData(newer, false)
      releaseOlderLoad()

      await expect(olderLoad).resolves.toBe(true)
      await expect(newerLoad).resolves.toBe(false)
      expect(app.rootGraph.extra).toMatchObject({ marker: 'older' })
    })

    describe('pending camera restore while the canvas is hidden', () => {
      let canvasElement: HTMLCanvasElement

      beforeEach(() => {
        canvasElement = createTestCanvasElement({ visible: false })
        document.body.append(canvasElement)
        app.canvasElRef.value = canvasElement
        Reflect.set(app, 'rootGraphInternal', new LGraph())
        Reflect.set(mockCanvas, 'ds', createTestDragAndScale())
        Reflect.set(mockCanvas, 'bgcanvas', createTestCanvasElement())
        useCanvasScheduler().cancel('graph-load-camera')
      })

      function revealCanvas() {
        setCanvasVisible(canvasElement, true)
        useCanvasScheduler().flush()
      }

      it.for([
        {
          target: 'active',
          arrange: (workflow: ComfyWorkflow) => workflow,
        },
        {
          target: 'background',
          arrange: (_workflow: ComfyWorkflow) => {
            const background = new ComfyWorkflow({
              path: 'workflows/background-camera.json',
              modified: 0,
              size: 0,
            })
            background.adoptGraph(new LGraph())
            return background
          },
        },
      ])('survives an undo in the $target workflow', async ({ arrange }) => {
        const workflow = new ComfyWorkflow({
          path: 'workflows/camera.json',
          modified: 0,
          size: 0,
        })

        await app.loadGraphData(createWorkflowGraphData(), true, true, workflow)
        workflow.adoptGraph(app.rootGraph)
        const undone = arrange(workflow)
        await app.loadGraphData(createWorkflowGraphData(), false, false, undone)
        revealCanvas()

        expect(mockCanvas.draw).toHaveBeenCalledWith(true, true)
      })

      it('is dropped when a different anonymous graph loads', async () => {
        await app.loadGraphData(createWorkflowGraphData(), true, true)
        await app.loadGraphData(createWorkflowGraphData(), true, false)
        revealCanvas()

        expect(mockCanvas.draw).not.toHaveBeenCalled()
      })

      it('is dropped when another root graph is activated before the canvas shows', async () => {
        const workflow = new ComfyWorkflow({
          path: 'workflows/camera.json',
          modified: 0,
          size: 0,
        })

        await app.loadGraphData(createWorkflowGraphData(), true, true, workflow)
        app.activateRootGraph(new LGraph())
        revealCanvas()

        expect(mockCanvas.draw).not.toHaveBeenCalled()
      })

      it('runs once its own graph returns to the canvas after a tab round trip', async () => {
        const workflow = new ComfyWorkflow({
          path: 'workflows/camera.json',
          modified: 0,
          size: 0,
        })

        await app.loadGraphData(createWorkflowGraphData(), true, true, workflow)
        const graph = app.rootGraph
        workflow.adoptGraph(graph)
        app.activateRootGraph(new LGraph())
        expect(app.hasPendingCamera(graph)).toBe(true)
        app.activateRootGraph(graph)
        revealCanvas()

        expect(mockCanvas.draw).toHaveBeenCalledWith(true, true)
        expect(app.hasPendingCamera(graph)).toBe(false)
      })

      it.for([
        { restoreView: true, pending: true },
        { restoreView: false, pending: false },
      ])(
        'is set by an API JSON import when view restore is $restoreView',
        async ({ restoreView, pending }) => {
          useSettingStore().settingValues['Comfy.EnableWorkflowViewRestore'] =
            restoreView

          await app.loadApiJson({}, 'api-camera')

          expect(app.hasPendingCamera(app.rootGraph)).toBe(pending)
        },
      )
    })

    it('brackets an API JSON import with graph-load hooks', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)

      await app.loadApiJson({}, 'empty.json')

      expect(mockWorkflowService.beforeLoadNewGraph).toHaveBeenCalledWith(false)
      expect(
        mockExtensionService.invokeExtensionsAsync.mock.calls.map(
          ([hook]) => hook,
        ),
      ).toEqual(['beforeLoadGraph', 'afterConfigureGraph', 'afterLoadGraph'])
    })

    it('loads API JSON as a new workflow when no file name is given', async () => {
      await useRealWorkflowService()
      const workflowStore = useWorkflowStore()
      workflowStore.provideChangeTracker(ChangeTracker)
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(mockCanvas, 'ds', createTestDragAndScale())
      vi.mocked(workflowStore.createNewTemporary).mockRestore()
      vi.mocked(workflowStore.getWorkflowByPath).mockRestore()
      vi.mocked(workflowStore.isActive).mockRestore()
      vi.mocked(workflowStore.openWorkflow).mockRestore()

      await app.loadApiJson({})

      expect(mockWorkflowService.afterLoadNewGraph).toHaveBeenCalledOnce()
      expect(
        mockWorkflowService.afterLoadNewGraph.mock.calls[0]?.[0]?.value,
      ).toBeNull()
      const imported = workflowStore.activeWorkflow
      assert.exists(imported)
      expect(imported.isTemporary).toBe(true)
      expect(imported.graph).toBe(graph)
    })

    it('creates subgraph nodes from the returning root when graphs share a definition ID', () => {
      const first = new LGraph()
      Reflect.set(app, 'rootGraphInternal', first)
      const definition = createTestSubgraph().asSerialisable()
      const firstSubgraph = first.createSubgraph(definition)
      const second = new LGraph()
      const secondSubgraph = second.createSubgraph(definition)
      for (const [index, graph] of [first, second].entries()) {
        const owner = new ComfyWorkflow({
          path: `workflows/subgraph-${index}.json`,
          modified: 0,
          size: 0,
        })
        owner.adoptGraph(graph)
        useWorkflowStore().attachWorkflow(owner)
      }
      app.activateRootGraph(first)
      app.activateRootGraph(second)
      app.activateRootGraph(first)
      const node = LiteGraph.createNode(definition.id)
      assert(node && 'subgraph' in node)
      expect(node.subgraph).toBe(firstSubgraph)
      expect(node.subgraph).not.toBe(secondSubgraph)
    })

    it('cancels framing an empty workflow once the user leaves it', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(mockCanvas, 'ds', createTestDragAndScale())
      const left = new LGraph()
      left.add(new LGraphNode('Note'))
      Reflect.set(app, 'rootGraphInternal', left)
      Reflect.set(mockCanvas, 'graph', left)
      const schedule = vi.spyOn(useCanvasScheduler(), 'schedule')
      onTestFinished(() => schedule.mockRestore())

      app.frameNodesArrivingInEmptyWorkflow(left)
      app.activateRootGraph(new LGraph())
      app.activateRootGraph(left)
      Reflect.set(mockCanvas, 'graph', left)
      await new Promise((resolve) => requestAnimationFrame(resolve))

      const framing = schedule.mock.calls
        .map(([task]) => task)
        .filter((task) => task.key === 'empty-workflow-return-camera')
      expect(framing).toHaveLength(1)
      expect(framing[0].isCurrent?.()).toBe(false)
    })

    it('lets the set-graph hash publish when an API import replaces an owned root', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      const owner = new ComfyWorkflow({
        path: 'workflows/owner.json',
        modified: 0,
        size: 0,
      })
      const ownedGraph = new LGraph()
      owner.adoptGraph(ownedGraph)
      useWorkflowStore().attachWorkflow(owner)
      Reflect.set(app, 'rootGraphInternal', ownedGraph)

      await app.loadApiJson({}, 'empty.json')

      expect(app.rootGraph).not.toBe(ownedGraph)
      expect(
        useSubgraphNavigationStore().suppressRootGraphHash,
      ).not.toHaveBeenCalled()
    })

    it.for([
      {
        format: 'API JSON',
        load: () =>
          app.loadApiJson(
            { '1': { class_type: 'KSampler', inputs: { steps: 20 } } },
            'sampler.json',
          ),
      },
      {
        format: 'A1111',
        load: async () => {
          vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
            parameters: 'positive\nNegative prompt: negative\nSteps: 20',
          })
          mockImportA1111.mockImplementation(
            async (incomingGraph, _parameters, beforeGraphClear) => {
              await beforeGraphClear?.()
              incomingGraph.clear()
              const sampler = LiteGraph.createNode('KSampler')
              assert(sampler)
              incomingGraph.add(sampler)
              return 'imported'
            },
          )
          await app.handleFile(createTestFile('a1111.png', 'image/png'))
        },
      },
    ])(
      'applies synchronous afterConfigureGraph widget writes as load provenance for $format imports',
      async ({ load }) => {
        app.canvasElRef.value = document.createElement('canvas')
        const graph = new LGraph()
        Reflect.set(app, 'rootGraphInternal', graph)
        class KSampler extends LGraphNode {
          constructor(title = 'KSampler') {
            super(title)
            this.addWidget('number', 'steps', 20, () => {})
            this.serialize_widgets = true
          }
        }
        LiteGraph.registerNodeType('KSampler', KSampler)
        const intents: GraphIntentEvent[] = []
        const unsubscribe = onGraphIntent((event) => {
          if (event.type === 'set_widget') intents.push(event)
        })
        mockExtensionService.invokeExtensionsAsync.mockImplementation(
          async (hook) => {
            if (hook !== 'afterConfigureGraph') return
            const steps = app.rootGraph
              .findNodesByType('KSampler')[0]
              ?.widgets?.find((widget) => widget.name === 'steps')
            if (steps) steps.value = 47
          },
        )

        try {
          await load()
        } finally {
          unsubscribe()
          LiteGraph.unregisterNodeType('KSampler')
        }

        expect(
          app.rootGraph.findNodesByType('KSampler')[0]?.widgets?.[0]?.value,
        ).toBe(47)
        expect(intents).toContainEqual(
          expect.objectContaining({
            source: 'load',
            name: 'steps',
            value: 47,
            previous: 20,
          }),
        )
        expect(intents.map(({ source }) => source)).not.toContain('local')
      },
    )

    it('closes a failed API JSON lifecycle and resumes undo capture', async () => {
      app.canvasElRef.value = document.createElement('canvas')
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      vi.spyOn(useNodeReplacementStore(), 'load').mockRejectedValueOnce(
        new Error('replacement lookup failed'),
      )

      await expect(app.loadApiJson({}, 'broken.json')).rejects.toThrow(
        'replacement lookup failed',
      )

      expect(
        mockExtensionService.invokeExtensionsAsync.mock.calls.map(
          ([hook]) => hook,
        ),
      ).toEqual(['beforeLoadGraph', 'onGraphLoadError'])
      onTestFinished(attachLegacyUI(app))
      const workflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/recovered.json',
          modified: 0,
          size: 0,
        }),
      )
      const tracker = markRaw(
        new ChangeTracker(
          workflow,
          structuredClone(graph.serialize()) as ComfyWorkflowJSON,
        ),
      )
      workflow.changeTracker = tracker
      workflow.adoptGraph(graph)
      useWorkflowStore().activeWorkflow = workflow
      graph.add(new LGraphNode('after-failure'))
      tracker.captureCanvasState()
      expect(tracker.activeState.nodes.map((node) => node.title)).toEqual([
        'after-failure',
      ])
    })

    it.for([
      {
        format: 'API JSON',
        load: () => app.loadApiJson({}, 'empty.json'),
      },
      {
        format: 'A1111',
        load: async () => {
          vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
            parameters: 'positive\nNegative prompt: negative\nSteps: 20',
          })
          mockImportA1111.mockImplementation(
            async (incomingGraph, _parameters, beforeGraphClear) => {
              await beforeGraphClear?.()
              incomingGraph.clear()
              return 'imported'
            },
          )
          await app.handleFile(createTestFile('a1111.png', 'image/png'))
        },
      },
    ])(
      'does not capture a $format import into the outgoing workflow',
      async ({ load }) => {
        onTestFinished(attachLegacyUI(app))
        app.canvasElRef.value = document.createElement('canvas')
        const graph = new LGraph()
        graph.add(new LGraphNode('outgoing'))
        Reflect.set(app, 'rootGraphInternal', graph)
        const outgoing = markLoaded(
          new ComfyWorkflow({
            path: 'workflows/outgoing-api.json',
            modified: 0,
            size: 0,
          }),
        )
        const outgoingState = structuredClone(
          graph.serialize(),
        ) as ComfyWorkflowJSON
        const tracker = markRaw(new ChangeTracker(outgoing, outgoingState))
        outgoing.changeTracker = tracker
        useWorkflowStore().activeWorkflow = outgoing
        mockExtensionService.invokeExtensionsAsync.mockImplementation(
          async (hook) => {
            if (hook === 'afterConfigureGraph') tracker.captureCanvasState()
          },
        )

        await load()

        expect(tracker.activeState).toEqual(outgoingState)
        expect(tracker.undoQueue).toHaveLength(0)
      },
    )

    it.for([
      {
        path: 'API JSON',
        load: () => app.loadApiJson({}, 'empty.json'),
      },
      {
        path: 'A1111',
        load: async () => {
          vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
            parameters: 'positive\nNegative prompt: negative\nSteps: 20',
          })
          mockImportA1111.mockImplementation(
            async (_graph, _parameters, beforeGraphClear) => {
              await beforeGraphClear?.()
              return 'imported'
            },
          )
          await app.handleFile(createTestFile('a1111.png', 'image/png'))
        },
      },
    ])(
      'flushes an outgoing edit made during $path preparation',
      async ({ load }) => {
        app.canvasElRef.value = document.createElement('canvas')
        const graph = new LGraph()
        graph.add(new LGraphNode('outgoing'))
        Reflect.set(app, 'rootGraphInternal', graph)
        Reflect.set(mockCanvas, 'ds', { scale: 1, offset: [0, 0] })
        onTestFinished(attachLegacyUI(app))
        await useRealWorkflowService()
        const outgoing = markLoaded(
          new ComfyWorkflow({
            path: 'workflows/pending-edit.json',
            modified: 0,
            size: 0,
          }),
        )
        const tracker = markRaw(
          new ChangeTracker(
            outgoing,
            structuredClone(graph.serialize()) as ComfyWorkflowJSON,
          ),
        )
        outgoing.changeTracker = tracker
        outgoing.adoptGraph(graph)
        useWorkflowStore().activeWorkflow = outgoing
        mockExtensionService.invokeExtensionsAsync.mockImplementation(
          async (hook) => {
            if (hook === 'beforeLoadGraph')
              graph.nodes[0].title = 'edited-during-preparation'
          },
        )

        await load()

        expect(tracker.activeState.nodes.map((node) => node.title)).toEqual([
          'edited-during-preparation',
        ])
      },
    )
  })

  describe('nodeOutputs', () => {
    it('does O(1) work per write instead of rebuilding the whole output record (#16008)', () => {
      // Regression for a per-write full-record rekey: each write used to
      // call `replaceOutputsFromLegacy`, an O(N) `mapKeys` rebuild of every
      // node's entry, making N sequential output writes O(N^2) overall. A
      // reintroduction of that path would fail this by calling
      // `replaceOutputsFromLegacy` and by triggering more than one
      // `setOutputFromLegacy` commit per single-key write.
      app.vueAppReady = true
      const nodeCount = 50
      const storedOutputs = new Map<string, NodeExecutionOutput>()
      vi.mocked(useNodeOutputStore().setOutputFromLegacy).mockImplementation(
        (id, output) => storedOutputs.set(id, output),
      )

      for (let i = 0; i < nodeCount; i++) {
        vi.mocked(useNodeOutputStore().setOutputFromLegacy).mockClear()
        app.nodeOutputs[String(i)] = { images: [{ filename: `${i}.png` }] }
        expect(useNodeOutputStore().setOutputFromLegacy).toHaveBeenCalledOnce()
        expect(useNodeOutputStore().setOutputFromLegacy).toHaveBeenCalledWith(
          String(i),
          {
            images: [{ filename: `${i}.png` }],
          },
        )
      }

      expect(
        useNodeOutputStore().replaceOutputsFromLegacy,
      ).not.toHaveBeenCalled()

      expect(storedOutputs.size).toBe(nodeCount)
      for (let i = 0; i < nodeCount; i++) {
        expect(storedOutputs.get(String(i))).toEqual({
          images: [{ filename: `${i}.png` }],
        })
      }
    })

    it('commits legacy property mutations to the output store', () => {
      app.vueAppReady = true
      const output = { images: [{ filename: 'legacy.png' }] }

      app.nodeOutputs['1'] = output
      expect(useNodeOutputStore().setOutputFromLegacy).toHaveBeenCalledWith(
        '1',
        output,
      )
      delete app.nodeOutputs['1']
      expect(useNodeOutputStore().removeOutputFromLegacy).toHaveBeenCalledWith(
        '1',
      )
    })

    it('commits nested legacy output mutations to the output store', () => {
      app.vueAppReady = true
      app.nodeOutputs['1'] = { images: [{ filename: 'first.png' }] }
      vi.mocked(useNodeOutputStore().setOutputFromLegacy).mockClear()

      const output = app.nodeOutputs['1']
      output.images = [{ filename: 'second.png' }]
      expect(useNodeOutputStore().setOutputFromLegacy).toHaveBeenCalledWith(
        '1',
        { images: [{ filename: 'second.png' }] },
      )
      vi.mocked(useNodeOutputStore().setOutputFromLegacy).mockClear()
      const images = output.images
      images.push({ filename: 'third.png' })
      expect(useNodeOutputStore().setOutputFromLegacy).toHaveBeenCalledWith(
        '1',
        {
          images: [{ filename: 'second.png' }, { filename: 'third.png' }],
        },
      )
      expect(app.nodeOutputs['1']).toBe(output)
      expect(output.images).toBe(images)

      vi.mocked(useNodeOutputStore().setOutputFromLegacy).mockClear()
      const image = images[0]
      image.filename = 'mutated.png'
      expect(useNodeOutputStore().setOutputFromLegacy).toHaveBeenCalledWith(
        '1',
        {
          images: [{ filename: 'mutated.png' }, { filename: 'third.png' }],
        },
      )
      expect(images[0]).toBe(image)
    })

    it('commits shared output mutations to the accessed entry', () => {
      app.vueAppReady = true
      const shared = { images: [{ filename: 'first.png' }] }
      app.nodeOutputs['1'] = shared
      app.nodeOutputs['2'] = shared
      void app.nodeOutputs['1']
      const second = app.nodeOutputs['2']
      vi.mocked(useNodeOutputStore().setOutputFromLegacy).mockClear()

      second.images = [{ filename: 'second.png' }]

      expect(useNodeOutputStore().setOutputFromLegacy).toHaveBeenCalledOnce()
      expect(useNodeOutputStore().setOutputFromLegacy).toHaveBeenCalledWith(
        '2',
        shared,
      )
    })

    it('commits only the changed entry after whole-record assignment', () => {
      app.vueAppReady = true
      app.nodeOutputs = { '1': { images: [{ filename: 'first.png' }] } }
      vi.mocked(useNodeOutputStore().setOutputFromLegacy).mockClear()

      const second = { images: [{ filename: 'second.png' }] }
      app.nodeOutputs['2'] = second

      expect(useNodeOutputStore().setOutputFromLegacy).toHaveBeenCalledOnce()
      expect(useNodeOutputStore().setOutputFromLegacy).toHaveBeenCalledWith(
        '2',
        second,
      )
    })
  })

  describe('queuePrompt', () => {
    function prepareEmptyPromptQueue(target = app, graph = new LGraph()) {
      const workflow = new ComfyWorkflow({
        path: 'workflows/review.json',
        modified: 0,
        size: 0,
      })
      Reflect.set(target, 'rootGraphInternal', graph)
      onTestFinished(attachLegacyUI(target))
      useCanvasStore().currentGraph = graph
      workflow.adoptGraph(graph)
      useWorkflowStore().activeWorkflow = markLoaded(workflow)
      vi.spyOn(target, 'graphToPrompt').mockResolvedValue({
        output: {},
        workflow: createWorkflowGraphData(),
      })
      vi.spyOn(api, 'dispatchCustomEvent').mockImplementation(() => true)
      return workflow
    }

    function preparePendingBalanceRead() {
      vi.spyOn(distribution, 'isCloud', 'get').mockReturnValue(true)
      prepareEmptyPromptQueue()
      useAuthStore().currentUser = fromPartial({ uid: 'owner' })
      const config = useRemoteConfigStore()
      config.acceptConfig(
        {
          free_tier_balance: { allowance: 5, used: 4, remaining: 1 },
        },
        true,
      )
      const quota = useFreeTierQuota()
      let resolveRead!: (response: Response) => void
      const pending = new Promise<Response>((resolve) => {
        resolveRead = resolve
      })
      const read = vi
        .spyOn(api, 'fetchApi')
        .mockImplementation((_route, options) => {
          options?.onAuthHeader?.(true)
          return pending
        })
      return { config, quota, read, resolveRead }
    }

    it.for([
      {
        scenario: 'several prompts are accepted during a slow read',
        batchCount: 3,
        second: async () => ({ prompt_id: 'second' }),
        firstRead: () =>
          Response.json({
            free_tier_balance: { allowance: 5, used: 4, remaining: 1 },
          }),
      },
      {
        scenario: 'Cloud reports exhaustion while a read is failing',
        batchCount: 2,
        second: async () => {
          throw new PromptExecutionError(
            {
              error: {
                type: 'FREE_TIER_EXHAUSTED',
                message: 'No free runs left',
                details: '',
              },
              node_errors: {},
            },
            402,
          )
        },
        firstRead: () => new Response(null, { status: 503 }),
      },
    ])(
      'gets the final balance in one trailing read when $scenario',
      async ({ batchCount, second, firstRead }) => {
        const { quota, read, resolveRead } = preparePendingBalanceRead()
        const post = vi
          .spyOn(api, 'queuePrompt')
          .mockResolvedValueOnce({ prompt_id: 'first' })
          .mockImplementationOnce(second)
          .mockResolvedValueOnce({ prompt_id: 'third' })
        vi.mocked(
          useBillingDialogs().showSubscriptionRequiredDialog,
        ).mockResolvedValueOnce(true)

        await app.queuePrompt(0, batchCount)
        await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
        expect(post).toHaveBeenCalledTimes(batchCount)
        expect(quota.available.value).toBe(1)
        read.mockImplementationOnce(async (_route, options) => {
          options?.onAuthHeader?.(true)
          return Response.json({
            free_tier_balance: { allowance: 5, used: 5, remaining: 0 },
          })
        })
        resolveRead(firstRead())

        await vi.waitFor(() => expect(quota.available.value).toBe(0))
        expect(read).toHaveBeenCalledTimes(2)
      },
    )

    it.for([
      {
        destination: 'custom deployment',
        remaining: 1,
        second: async () => ({ node_errors: {} }),
      },
      {
        destination: 'ordinary Cloud fallback',
        remaining: 0,
        second: async () => {
          throw new PromptExecutionError({ error: null }, 402)
        },
      },
    ])(
      'uses the confirmed balance for $destination after a partial batch',
      async ({ remaining, second }) => {
        const { config, quota, read, resolveRead } = preparePendingBalanceRead()
        const initial = config.config.free_tier_balance
        const post = vi
          .spyOn(api, 'queuePrompt')
          .mockResolvedValueOnce({ prompt_id: 'accepted' })
          .mockImplementationOnce(second)
        const pick = useDeploymentPickStore()
        Object.assign(pick, { pickedDeploymentId: 'deployment-a' })
        await app.queuePrompt(0, 2)
        await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
        expect(quota.available.value).toBe(1)
        expect(post).toHaveBeenCalledTimes(2)
        Object.assign(pick, { pickedDeploymentId: 'deployment-b' })
        setSelectedProjectId('project-b')
        onTestFinished(() => setSelectedProjectId(undefined))
        resolveRead(
          Response.json({
            free_tier_balance: { allowance: 5, used: 5 - remaining, remaining },
          }),
        )
        await vi.waitFor(() =>
          expect(config.config.free_tier_balance).not.toBe(initial),
        )
        expect(quota.available.value).toBe(remaining)
        expect(quota.freeTierExecutionPermitted.value).toBe(remaining > 0)
      },
    )

    function prepareVisibleImageRunRefusal() {
      const graph = new LGraph()
      const node = new LGraphNode('SaveImage')
      node.comfyClass = 'SaveImage'
      graph.add(node)
      prepareEmptyPromptQueue(app, graph)
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
      vi.mocked(heldForCustomBuild).mockReturnValueOnce(true)
      const post = vi.spyOn(api, 'queuePrompt')
      const trackRunImageOutput = vi.fn()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackRunImageOutput })
      setTelemetryRegistry(registry)
      onTestFinished(() => setTelemetryRegistry(null))
      return { post, trackRunImageOutput }
    }

    it.for([
      {
        platform: 'browser',
        host: undefined,
        events: [
          { phase: 'started' },
          { phase: 'resolved', outcome: 'submission_failed' },
        ],
      },
      {
        platform: 'Desktop without the dedicated relay',
        host: { Telemetry: { capture: vi.fn() } },
        events: [],
      },
    ])(
      'checks visible-image cohort eligibility before a Run refusal on $platform',
      async ({ host, events }) => {
        vi.stubGlobal('__comfyDesktop2', host)
        const { post, trackRunImageOutput } = prepareVisibleImageRunRefusal()

        await expect(
          app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } }),
        ).resolves.toBe(false)
        expect(post).not.toHaveBeenCalled()
        expect(trackRunImageOutput.mock.calls.map(([event]) => event)).toEqual(
          events.map((event) => expect.objectContaining(event)),
        )
      },
    )

    it.for(['local', 'cloud'] as const)(
      'sends Desktop %s Run vitals through the native relay with the former flags off',
      async (mode) => {
        vi.spyOn(distribution, 'isCloud', 'get').mockReturnValue(
          mode === 'cloud',
        )
        const captureRunImageOutput = vi.fn()
        const isLocalRunImageOutputEnabled = vi.fn().mockResolvedValue(false)
        vi.stubGlobal('__comfyDesktop2', {
          Telemetry: { captureRunImageOutput, isLocalRunImageOutputEnabled },
        })
        const { post } = prepareVisibleImageRunRefusal()
        if (mode === 'cloud') {
          const registry = new TelemetryRegistry()
          registry.registerProvider(new HostTelemetrySink())
          setTelemetryRegistry(registry)
        } else {
          setTelemetryRegistry(null)
        }

        await expect(
          app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } }),
        ).resolves.toBe(false)

        expect(post).not.toHaveBeenCalled()
        expect(isLocalRunImageOutputEnabled).not.toHaveBeenCalled()
        expect(captureRunImageOutput.mock.calls).toEqual([
          [
            'app:workflow_run_image_output_started',
            expect.objectContaining({ duration_ms: 1 }),
          ],
          [
            'app:workflow_run_image_output_resolved',
            expect.objectContaining({ outcome: 'submission_failed' }),
          ],
        ])
      },
    )

    it('keeps an accepted Desktop Run queued when the native telemetry bridge throws', async () => {
      const captureRunImageOutput = vi.fn(() => {
        throw new Error('Native telemetry bridge unavailable')
      })
      vi.stubGlobal('__comfyDesktop2', { Telemetry: { captureRunImageOutput } })
      vi.spyOn(distribution, 'isCloud', 'get').mockReturnValue(false)

      const graph = new LGraph()
      const node = new LGraphNode('SaveImage')
      node.comfyClass = 'SaveImage'
      graph.add(node)
      prepareEmptyPromptQueue(app, graph)
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
      vi.mocked(app.graphToPrompt).mockResolvedValue({
        workflow: createWorkflowGraphData(),
        output: { [node.id]: { class_type: 'SaveImage', inputs: {} } },
      })
      const promptId = 'desktop-run-telemetry-bridge-failure'
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({ prompt_id: promptId })
      onTestFinished(() => runImageOutput.observeFailure(promptId, 'cancelled'))

      await expect(
        app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } }),
      ).resolves.toBe(true)
      expect(useExecutionStore().queuedJobs[promptId]).toBeDefined()
      runImageOutput.recordCachedNodes(promptId, [node.id])
      runImageOutput.observeExecutionCompleted(promptId)
      expect(captureRunImageOutput).toHaveBeenCalledTimes(2)
    })

    it.for([false, undefined])(
      'sends browser Run vitals when the former server flag is %s',
      async (enabled) => {
        vi.spyOn(distribution, 'isCloud', 'get').mockReturnValue(true)
        const configStore = useRemoteConfigStore()
        const previousConfig = configStore.config
        const wasAuthenticated = configStore.isAuthenticatedConfigLoaded
        const config = {
          ...previousConfig,
          workflow_run_image_output_enabled: enabled,
        }
        configStore.acceptConfig(config, wasAuthenticated)
        onTestFinished(() =>
          configStore.acceptConfig(previousConfig, wasAuthenticated),
        )
        vi.stubGlobal('__comfyDesktop2', undefined)
        const graph = new LGraph()
        const topLevel = new LGraphNode('SaveImage')
        topLevel.comfyClass = 'SaveImage'
        graph.add(topLevel)
        prepareEmptyPromptQueue(app, graph)
        useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
        vi.mocked(app.graphToPrompt).mockResolvedValue({
          workflow: createWorkflowGraphData(),
          output: {
            [topLevel.id]: { class_type: 'SaveImage', inputs: {} },
            '8:1': { class_type: 'SaveImage', inputs: {} },
          },
        })
        const promptId = 'top-level-save-image'
        vi.spyOn(api, 'queuePrompt').mockResolvedValue({ prompt_id: promptId })
        const trackRunImageOutput = vi.fn()
        const registry = new TelemetryRegistry()
        registry.registerProvider({ trackRunImageOutput })
        setTelemetryRegistry(registry)
        onTestFinished(() => setTelemetryRegistry(null))

        await expect(
          app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } }),
        ).resolves.toBe(true)
        runImageOutput.recordCachedNodes(promptId, [topLevel.id])
        runImageOutput.observeExecutionCompleted(promptId)

        expect(trackRunImageOutput.mock.calls.map(([event]) => event)).toEqual([
          expect.objectContaining({ phase: 'started' }),
          expect.objectContaining({ phase: 'resolved', outcome: 'cache_only' }),
        ])
      },
    )

    function prepareSkippedSaveImage() {
      vi.stubGlobal('__comfyDesktop2', undefined)
      vi.spyOn(distribution, 'isCloud', 'get').mockReturnValue(true)
      const graph = new LGraph()
      const topLevel = new LGraphNode('SaveImage')
      topLevel.comfyClass = 'SaveImage'
      graph.add(topLevel)
      prepareEmptyPromptQueue(app, graph)
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
      vi.mocked(app.graphToPrompt).mockResolvedValue({
        workflow: createWorkflowGraphData(),
        output: {
          [topLevel.id]: { class_type: 'SaveImage', inputs: {} },
          '8': { class_type: 'PreviewImage', inputs: {} },
        },
      })
      const promptId = 'skipped-save-image'
      const nodeErrors = {
        '7': {
          ...nodeError([validationError('required_input_missing', 'image')]),
          dependent_outputs: [String(topLevel.id)],
        },
      }
      const executionStore = useExecutionStore()
      executionStore.bindExecutionEvents()
      onTestFinished(() => executionStore.unbindExecutionEvents())
      const socket: EventTarget = api
      function dispatchSkips() {
        socket.dispatchEvent(
          new CustomEvent('prompt_outputs_skipped', {
            detail: { prompt_id: promptId, node_errors: nodeErrors },
          }),
        )
      }
      const trackRunImageOutput = vi.fn()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackRunImageOutput })
      setTelemetryRegistry(registry)
      onTestFinished(() => setTelemetryRegistry(null))
      return { promptId, nodeErrors, dispatchSkips, trackRunImageOutput }
    }

    it('does not track a Run when the response skips its only SaveImage target', async () => {
      const { promptId, nodeErrors, trackRunImageOutput } =
        prepareSkippedSaveImage()
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({
        prompt_id: promptId,
        node_errors: nodeErrors,
      })

      await app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } })
      runImageOutput.observeExecutionCompleted(promptId)

      expect(trackRunImageOutput).not.toHaveBeenCalled()
    })

    it('does not track a Run when a socket frame skips its only SaveImage before acknowledgement', async () => {
      const { promptId, dispatchSkips, trackRunImageOutput } =
        prepareSkippedSaveImage()
      vi.spyOn(api, 'queuePrompt').mockImplementation(async () => {
        dispatchSkips()
        return { prompt_id: promptId, node_errors: {} }
      })

      await app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } })
      runImageOutput.observeExecutionCompleted(promptId)

      expect(trackRunImageOutput).not.toHaveBeenCalled()
    })

    it('does not track a Run when a socket frame skips its only SaveImage after acknowledgement', async () => {
      const { promptId, dispatchSkips, trackRunImageOutput } =
        prepareSkippedSaveImage()
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({
        prompt_id: promptId,
        node_errors: {},
      })

      await app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } })
      dispatchSkips()
      runImageOutput.observeExecutionCompleted(promptId)

      expect(trackRunImageOutput).not.toHaveBeenCalled()
    })

    it('does not track an accepted Run when Chat pruning removes every SaveImage', async () => {
      const graph = new LGraph()
      function addNode(type: string) {
        const node = new LGraphNode(type)
        node.comfyClass = type
        graph.add(node)
        return String(node.id)
      }
      const chat = addNode('ChatInput')
      const encode = addNode('CLIPTextEncode')
      const sample = addNode('KSampler')
      const decode = addNode('VAEDecode')
      const save = addNode('SaveImage')
      const empty = addNode('EmptyImage')
      const preview = addNode('PreviewImage')
      prepareEmptyPromptQueue(app, graph)
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
      useNodeDefStore().updateNodeDefs(
        ['ChatInput', 'EmptyImage', 'PreviewImage'].map((name) => ({
          name,
          display_name: name,
          category: 'test',
          python_module:
            name === 'ChatInput' ? 'comfy_extras.nodes_chat' : 'nodes',
          description: '',
          output: [],
          output_node: name === 'PreviewImage',
          input: {},
        })),
      )
      const previewPrompt = {
        [empty]: {
          class_type: 'EmptyImage',
          inputs: { width: 64, height: 64, batch_size: 1, color: 0 },
        },
        [preview]: {
          class_type: 'PreviewImage',
          inputs: { images: [empty, 0] },
        },
      }
      vi.mocked(app.graphToPrompt).mockResolvedValue({
        workflow: createWorkflowGraphData(),
        output: {
          [chat]: { class_type: 'ChatInput', inputs: {} },
          [encode]: {
            class_type: 'CLIPTextEncode',
            inputs: { text: [chat, 0] },
          },
          [sample]: {
            class_type: 'KSampler',
            inputs: { positive: [encode, 0] },
          },
          [decode]: {
            class_type: 'VAEDecode',
            inputs: { samples: [sample, 0] },
          },
          [save]: { class_type: 'SaveImage', inputs: { images: [decode, 0] } },
          ...previewPrompt,
        },
      })
      const promptId = 'preview-only'
      const post = vi
        .spyOn(api, 'queuePrompt')
        .mockResolvedValue({ prompt_id: promptId })
      const trackRunImageOutput = vi.fn()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackRunImageOutput })
      setTelemetryRegistry(registry)
      onTestFinished(() => setTelemetryRegistry(null))

      await expect(
        app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } }),
      ).resolves.toBe(true)
      expect(post).toHaveBeenCalledExactlyOnceWith(
        0,
        expect.objectContaining({ output: previewPrompt }),
        expect.anything(),
      )
      runImageOutput.recordCachedNodes(promptId, [])
      runImageOutput.observeExecutionCompleted(promptId)
      expect(trackRunImageOutput).not.toHaveBeenCalled()
    })

    it('only runs independent outputs when the workflow also contains Chat', async () => {
      prepareEmptyPromptQueue()
      useNodeDefStore().updateNodeDefs(
        ['Chat', 'ChatInput'].map((name) => ({
          name,
          display_name: name,
          category: 'test',
          python_module: 'comfy_extras.nodes_chat',
          description: '',
          output: [],
          output_node: name === 'Chat',
          input: {},
        })),
      )
      vi.mocked(app.graphToPrompt).mockResolvedValue({
        workflow: createWorkflowGraphData(),
        output: {
          '1': { class_type: 'ChatInput', inputs: {} },
          '2': { class_type: 'TextGenerateV2', inputs: { prompt: ['1', 0] } },
          '3': { class_type: 'Chat', inputs: { text: ['2', 0] } },
          '4': { class_type: 'SaveImage', inputs: { images: ['2', 0] } },
          '5': { class_type: 'SaveImage', inputs: {} },
        },
      })
      const post = vi
        .spyOn(api, 'queuePrompt')
        .mockResolvedValue({ prompt_id: 'job' })

      await expect(app.queuePrompt(0)).resolves.toBe(true)
      expect(post).toHaveBeenCalledExactlyOnceWith(
        0,
        expect.objectContaining({
          workflow: expect.anything(),
          output: { '5': { class_type: 'SaveImage', inputs: {} } },
        }),
        expect.objectContaining({ partialExecutionTargets: undefined }),
      )
      const sendsNode = vi.mocked(heldForCustomBuild).mock.lastCall![2]
      expect(sendsNode('5')).toBe(true)
      expect(sendsNode('2')).toBe(false)

      await expect(
        app.queuePrompt(0, 1, {
          queueNodeIds: [createNodeExecutionId([toNodeId(4)])],
        }),
      ).resolves.toBe(false)
      expect(post).toHaveBeenCalledOnce()
    })

    it('sends the ids of the workflow that owns the submitted graph when a before-queue callback switches tabs', async () => {
      const root = new LGraph()
      const node = new LGraphNode('KSampler')
      root.add(node)
      const queued = prepareEmptyPromptQueue(app, root)
      const other = new ComfyWorkflow({
        path: 'workflows/other.json',
        modified: 0,
        size: 0,
      })
      onTestFinished(clearProjectWorkflowMeta)
      setProjectWorkflowMeta(queued.instanceId, {
        id: 'wf-queued',
        projectId: 'project-1',
        latestVersion: 1,
        versionId: 'ver-queued',
      })
      setProjectWorkflowMeta(other.instanceId, {
        id: 'wf-other',
        projectId: 'project-1',
        latestVersion: 1,
        versionId: 'ver-other',
      })
      const widget = node.addWidget('number', 'seed', 0, () => {})
      widget.beforeQueued = () => {
        useWorkflowStore().activeWorkflow = markLoaded(other)
      }
      api.clientId = 'client-1'
      onTestFinished(() => {
        api.clientId = undefined
      })
      const post = vi
        .spyOn(api, 'queuePrompt')
        .mockResolvedValue({ prompt_id: 'job-1' })

      await app.queuePrompt(0, 1, {
        submission: {
          promptId: 'job-1',
          prepare: (output) => output,
          settle: () => {},
        },
      })

      expect(post.mock.lastCall?.[2]?.cloudWorkflow).toEqual({
        workflowId: 'wf-queued',
        workflowVersionId: 'ver-queued',
      })
    })

    it('sends the current path of a saved workflow renamed while its prompt builds', async () => {
      vi.spyOn(distribution, 'isCloud', 'get').mockReturnValue(true)
      prepareEmptyPromptQueue()
      const saved = new ComfyWorkflow({
        path: 'workflows/before.json',
        modified: 1,
        size: 10,
      })
      useWorkflowStore().activeWorkflow = markLoaded(saved)
      vi.mocked(app.graphToPrompt).mockImplementationOnce(async () => {
        saved.updatePath('workflows/after.json')
        return { output: {}, workflow: createWorkflowGraphData() }
      })
      const post = vi
        .spyOn(api, 'queuePrompt')
        .mockResolvedValue({ prompt_id: 'job-1' })

      await app.queuePrompt(0)

      expect(post.mock.lastCall?.[2]?.workflowPath).toBe('workflows/after.json')
    })

    it("applies a shared subgraph definition's before-queue control once per Run", async () => {
      const root = new LGraph()
      const shared = createTestSubgraph({ rootGraph: root })
      const interior = new LGraphNode('KSampler')
      interior.comfyClass = 'KSampler'
      shared.add(interior)
      const seed = interior.addWidget('number', 'seed', 5, () => {}, {
        min: 0,
        max: 100,
        step2: 1,
      })
      useSettingStore().settingValues['Comfy.WidgetControlMode'] = 'before'
      const control = addValueControlWidget(interior, seed, 'increment')
      seed.linkedWidgets = [control]
      const beforeQueued = vi.spyOn(control, 'beforeQueued')
      const hosts = [1, 2].map(() => {
        const host = createTestSubgraphNode(shared, { parentGraph: root })
        root.add(host)
        return createNodeExecutionId([host.id, interior.id])
      })
      prepareEmptyPromptQueue(app, root)
      vi.mocked(app.graphToPrompt).mockRestore()
      const post = vi
        .spyOn(api, 'queuePrompt')
        .mockResolvedValue({ prompt_id: 'job' })

      await app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } })
      expect(beforeQueued).toHaveBeenCalledTimes(1)

      await app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } })
      expect(beforeQueued).toHaveBeenCalledTimes(2)
      expect(
        post.mock.calls.map(([, prompt]) =>
          hosts.map((id) => prompt.output[id].inputs.seed),
        ),
      ).toEqual([
        [5, 5],
        [6, 6],
      ])
    })

    it('advances both promoted seeds on hosts of a shared subgraph definition', async () => {
      const root = new LGraph()
      const shared = createTestSubgraph({ rootGraph: root })
      const interior = new LGraphNode('KSampler')
      interior.comfyClass = 'KSampler'
      shared.add(interior)
      interior.addInput('seed', 'INT').widget = { name: 'seed' }
      const seed = interior.addWidget('number', 'seed', 5, () => {}, {
        min: 0,
        max: 100,
        step2: 1,
      })
      seed.linkedWidgets = [addValueControlWidget(interior, seed, 'increment')]
      useSettingStore().settingValues['Comfy.WidgetControlMode'] = 'after'
      const first = createTestSubgraphNode(shared, { parentGraph: root })
      const second = createTestSubgraphNode(shared, { parentGraph: root })
      root.add(first)
      root.add(second)
      const result = promoteValueWidgetViaSubgraphInput(first, interior, seed)
      expect(result.ok).toBe(true)
      const hosts = [first, second]
      const controls = hosts.map((host) => {
        const widget = host.getWidgetFromSlot(host.inputs[0])
        if (!widget) throw new Error('Missing promoted seed')
        return widget
      })
      controls[1].value = 20
      const paths = hosts.map((host) =>
        createNodeExecutionId([host.id, interior.id]),
      )
      prepareEmptyPromptQueue(app, root)
      vi.mocked(app.graphToPrompt).mockRestore()
      const post = vi
        .spyOn(api, 'queuePrompt')
        .mockResolvedValue({ prompt_id: 'job' })

      await app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } })
      expect(controls.map((widget) => widget.value)).toEqual([6, 21])
      await app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } })
      expect(controls.map((widget) => widget.value)).toEqual([7, 22])
      expect(
        post.mock.calls.map(([, prompt]) =>
          paths.map((id) => prompt.output[id].inputs.seed),
        ),
      ).toEqual([
        [5, 20],
        [6, 21],
      ])
    })

    it('sends no job when the workflow needs a Custom Build', async () => {
      prepareEmptyPromptQueue()
      vi.mocked(heldForCustomBuild).mockReturnValueOnce(true)
      const post = vi.spyOn(api, 'queuePrompt')

      await expect(
        app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } }),
      ).resolves.toBe(false)
      expect(heldForCustomBuild).toHaveBeenCalledExactlyOnceWith(
        { trigger_source: 'button' },
        undefined,
        expect.any(Function),
      )
      expect(app.graphToPrompt).not.toHaveBeenCalled()
      expect(api.dispatchCustomEvent).not.toHaveBeenCalledWith(
        'promptQueueing',
        expect.anything(),
      )
      expect(post).not.toHaveBeenCalled()
    })

    it('decides the Custom Build hold before queueing from the active nodes', async () => {
      const graph = new LGraph()
      const active = new LGraphNode('active')
      const muted = new LGraphNode('muted')
      graph.add(active)
      graph.add(muted)
      muted.mode = LGraphEventMode.NEVER
      prepareEmptyPromptQueue(app, graph)
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({ prompt_id: 'job' })

      await app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } })

      const sendsNode = vi.mocked(heldForCustomBuild).mock.calls[0][2]
      expect(sendsNode(String(active.id))).toBe(true)
      expect(sendsNode(String(muted.id))).toBe(false)
      expect(sendsNode('99')).toBe(false)
      expect(sendsNode(undefined)).toBe(true)
    })

    it('leaves the Custom Build hold until after Chat pruning when the workflow has Chat', async () => {
      useNodeDefStore().updateNodeDefs([
        {
          name: 'Chat',
          display_name: 'Chat',
          category: 'test',
          python_module: 'comfy_extras.nodes_chat',
          description: '',
          output: [],
          output_node: true,
          input: {},
        },
      ])
      const graph = new LGraph()
      const chat = new LGraphNode('Chat')
      chat.type = 'Chat'
      const other = new LGraphNode('other')
      graph.add(chat)
      graph.add(other)
      prepareEmptyPromptQueue(app, graph)
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({ prompt_id: 'job' })

      await app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } })

      const sendsNode = vi.mocked(heldForCustomBuild).mock.calls[0][2]
      expect(sendsNode(String(other.id))).toBe(false)
      expect(sendsNode(undefined)).toBe(false)
    })

    it('decides the Custom Build hold before queueing when the Chat node is muted', async () => {
      useNodeDefStore().updateNodeDefs([
        {
          name: 'Chat',
          display_name: 'Chat',
          category: 'test',
          python_module: 'comfy_extras.nodes_chat',
          description: '',
          output: [],
          output_node: true,
          input: {},
        },
      ])
      const graph = new LGraph()
      const chat = new LGraphNode('Chat')
      chat.type = 'Chat'
      const other = new LGraphNode('other')
      graph.add(chat)
      graph.add(other)
      chat.mode = LGraphEventMode.NEVER
      prepareEmptyPromptQueue(app, graph)
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({ prompt_id: 'job' })

      await app.queuePrompt(0, 1, { intent: { trigger_source: 'button' } })

      const sendsNode = vi.mocked(heldForCustomBuild).mock.calls[0][2]
      expect(sendsNode(String(other.id))).toBe(true)
    })

    it('keeps an unrelated custom Chat output in an ordinary run', async () => {
      prepareEmptyPromptQueue()
      useNodeDefStore().updateNodeDefs([
        {
          name: 'Chat',
          display_name: 'Chat',
          python_module: 'custom_nodes.example',
          category: 'test',
          description: '',
          output: [],
          output_node: true,
          input: {},
        },
      ])
      const output = { '1': { class_type: 'Chat', inputs: {} } }
      vi.mocked(app.graphToPrompt).mockResolvedValue({
        workflow: createWorkflowGraphData(),
        output,
      })
      const post = vi
        .spyOn(api, 'queuePrompt')
        .mockResolvedValue({ prompt_id: 'job' })

      await expect(app.queuePrompt(0)).resolves.toBe(true)
      expect(post).toHaveBeenCalledWith(
        0,
        expect.objectContaining({ output }),
        expect.objectContaining({ partialExecutionTargets: undefined }),
      )
    })

    it.for([
      { status: undefined, outcome: 'unknown' },
      { status: 400, outcome: 'rejected' },
      { status: 503, outcome: 'unknown' },
    ])(
      'settles a failed Chat POST with status $status as $outcome without retrying',
      async ({ status, outcome }) => {
        prepareEmptyPromptQueue()
        const clientId = api.clientId
        api.clientId = 'chat-client'
        onTestFinished(() => {
          api.clientId = clientId
        })
        const post = vi
          .spyOn(api, 'queuePrompt')
          .mockRejectedValue(
            status === undefined
              ? new TypeError('Connection lost')
              : new PromptExecutionError({ error: null }, status),
          )
        const settle = vi.fn()

        await app.queuePrompt(0, 1, {
          submission: {
            promptId: 'chat-job',
            prepare: (output) => output,
            settle,
          },
        })

        expect(settle).toHaveBeenCalledExactlyOnceWith(outcome)
        expect(post).toHaveBeenCalledOnce()
      },
    )

    it('rejects Chat without posting when preparation declines', async () => {
      prepareEmptyPromptQueue()
      const clientId = api.clientId
      api.clientId = 'chat-client'
      onTestFinished(() => {
        api.clientId = clientId
      })
      const post = vi.spyOn(api, 'queuePrompt')
      const settle = vi.fn()

      await app.queuePrompt(0, 1, {
        submission: {
          promptId: 'chat-job',
          prepare: () => undefined,
          settle,
        },
      })

      expect(settle).toHaveBeenCalledExactlyOnceWith('rejected')
      expect(post).not.toHaveBeenCalled()
    })

    it('submits a targeted Chat run after the current Run finishes posting', async () => {
      prepareEmptyPromptQueue()
      const clientId = api.clientId
      api.clientId = 'chat-client'
      onTestFinished(() => {
        api.clientId = clientId
      })
      let resolveFirst!: (response: { prompt_id: string }) => void
      const first = new Promise<{ prompt_id: string }>((resolve) => {
        resolveFirst = resolve
      })
      const post = vi
        .spyOn(api, 'queuePrompt')
        .mockReturnValueOnce(first)
        .mockResolvedValueOnce({ prompt_id: 'chat-job' })
      const ordinary = app.queuePrompt(0)
      await vi.waitFor(() => expect(post).toHaveBeenCalledOnce())
      const target = createNodeExecutionId([toNodeId(3)])
      const settle = vi.fn()
      await expect(
        app.queuePrompt(0, 1, {
          queueNodeIds: [target],
          submission: {
            promptId: 'chat-job',
            prepare: (output) => output,
            settle,
          },
        }),
      ).resolves.toBe(false)
      expect(post).toHaveBeenCalledOnce()
      resolveFirst({ prompt_id: 'ordinary-job' })
      await ordinary
      expect(post).toHaveBeenCalledTimes(2)
      expect(post).toHaveBeenLastCalledWith(
        0,
        expect.anything(),
        expect.objectContaining({
          promptId: 'chat-job',
          partialExecutionTargets: [target],
        }),
      )
      expect(settle).toHaveBeenCalledExactlyOnceWith('accepted')
    })

    it("records a drained submission's node errors on the graph that queued it", async () => {
      const graphA = new LGraph()
      prepareEmptyPromptQueue(app, graphA)
      const nodeErrors: Record<string, NodeError> = {
        '1': {
          class_type: 'PreviewAny',
          dependent_outputs: ['1'],
          errors: [
            {
              type: 'required_input_missing',
              message: 'Required input is missing: source',
              details: '',
              extra_info: { input_name: 'source' },
            },
          ],
        },
      }
      let resolveFirst!: (value: { prompt_id: string }) => void
      const firstResponse = new Promise<{ prompt_id: string }>((resolve) => {
        resolveFirst = resolve
      })
      const queuePrompt = vi
        .spyOn(api, 'queuePrompt')
        .mockReturnValueOnce(firstResponse)
        .mockResolvedValueOnce({ prompt_id: 'job-b', node_errors: nodeErrors })
      const submissionA = app.queuePrompt(0)
      await vi.waitFor(() => expect(queuePrompt).toHaveBeenCalledOnce())
      const graphB = new LGraph()
      const workflowB = new ComfyWorkflow({
        path: 'workflows/b.json',
        modified: 0,
        size: 0,
      })
      workflowB.adoptGraph(graphB)
      Reflect.set(app, 'rootGraphInternal', graphB)
      useWorkflowStore().activeWorkflow = markLoaded(workflowB)
      await expect(app.queuePrompt(0)).resolves.toBe(false)

      resolveFirst({ prompt_id: 'job-a' })
      await submissionA

      const errorStore = useExecutionErrorStore()
      expect(errorStore.nodeErrorsFor(toRootGraphId(graphB.id))).toEqual(
        nodeErrors,
      )
      expect(errorStore.nodeErrorsFor(toRootGraphId(graphA.id))).toBeNull()
    })

    it('submits concurrent requests in LIFO order while enqueueing callers return false', async () => {
      prepareEmptyPromptQueue()
      let resolveFirst!: (value: { prompt_id: string }) => void
      const firstResponse = new Promise<{ prompt_id: string }>((resolve) => {
        resolveFirst = resolve
      })
      const queuePrompt = vi
        .spyOn(api, 'queuePrompt')
        .mockReturnValueOnce(firstResponse)
        .mockResolvedValue({ prompt_id: 'job-next' })

      const submission = app.queuePrompt(11)
      await vi.waitFor(() => expect(queuePrompt).toHaveBeenCalledOnce())
      await expect(app.queuePrompt(22)).resolves.toBe(false)
      await expect(app.queuePrompt(33)).resolves.toBe(false)
      expect(queuePrompt).toHaveBeenCalledOnce()

      resolveFirst({ prompt_id: 'job-first' })
      await expect(submission).resolves.toBe(true)

      expect(queuePrompt.mock.calls.map(([number]) => number)).toEqual([
        11, 33, 22,
      ])
      expect(
        vi
          .mocked(api.dispatchCustomEvent)
          .mock.calls.filter(([event]) => event === 'promptQueued'),
      ).toEqual([
        ['promptQueued', { number: 11, batchCount: 1, requestId: 1 }],
        ['promptQueued', { number: 33, batchCount: 1, requestId: 3 }],
        ['promptQueued', { number: 22, batchCount: 1, requestId: 2 }],
      ])
    })

    it('keeps pending submissions and request IDs independent for each app instance', async () => {
      prepareEmptyPromptQueue()
      const secondApp = new ComfyApp()
      secondApp.canvas = mockCanvas
      prepareEmptyPromptQueue(secondApp, app.rootGraph)
      let resolveFirst!: (value: { prompt_id: string }) => void
      const firstResponse = new Promise<{ prompt_id: string }>((resolve) => {
        resolveFirst = resolve
      })
      const queuePrompt = vi
        .spyOn(api, 'queuePrompt')
        .mockReturnValueOnce(firstResponse)
        .mockResolvedValue({ prompt_id: 'job-next' })

      const submission = app.queuePrompt(11)
      await vi.waitFor(() => expect(queuePrompt).toHaveBeenCalledOnce())
      await expect(app.queuePrompt(22)).resolves.toBe(false)
      await expect(secondApp.queuePrompt(33)).resolves.toBe(true)
      expect(queuePrompt.mock.calls.map(([number]) => number)).toEqual([11, 33])

      resolveFirst({ prompt_id: 'job-first' })
      await expect(submission).resolves.toBe(true)

      expect(queuePrompt.mock.calls.map(([number]) => number)).toEqual([
        11, 33, 22,
      ])
      expect(
        vi
          .mocked(api.dispatchCustomEvent)
          .mock.calls.filter(([event]) => event === 'promptQueued'),
      ).toEqual([
        ['promptQueued', { number: 33, batchCount: 1, requestId: 1 }],
        ['promptQueued', { number: 11, batchCount: 1, requestId: 1 }],
        ['promptQueued', { number: 22, batchCount: 1, requestId: 2 }],
      ])
    })

    describe('a project switch during a batch', () => {
      function selectProject(projectId: string | undefined) {
        setSelectedProjectId(projectId)
        onTestFinished(() => setSelectedProjectId(undefined))
      }

      const errorDialogOpen = () =>
        useDialogStore().isDialogOpen('global-error')

      it('stops the batch without an error dialog when the switch aborts a submission', async () => {
        selectProject('project-a')
        prepareEmptyPromptQueue()
        const queuePrompt = vi
          .spyOn(api, 'queuePrompt')
          .mockResolvedValueOnce({ prompt_id: 'job-1' })
          .mockImplementationOnce(() => {
            setSelectedProjectId('project-b')
            return Promise.reject(projectChangedAbort())
          })

        await expect(app.queuePrompt(0, 5)).resolves.toBe(false)

        expect(queuePrompt).toHaveBeenCalledTimes(2)
        expect(errorDialogOpen()).toBe(false)
      })

      it('stops quietly when the switch surfaces as a plain AbortError', async () => {
        selectProject('project-a')
        prepareEmptyPromptQueue()
        vi.spyOn(api, 'queuePrompt').mockImplementationOnce(() => {
          setSelectedProjectId('project-b')
          return Promise.reject(new DOMException('Aborted', 'AbortError'))
        })

        await expect(app.queuePrompt(0, 3)).resolves.toBe(false)

        expect(errorDialogOpen()).toBe(false)
      })

      it('does not submit the rest of a batch into the newly selected project', async () => {
        selectProject('project-a')
        prepareEmptyPromptQueue()
        const queuePrompt = vi
          .spyOn(api, 'queuePrompt')
          .mockImplementationOnce(() => {
            setSelectedProjectId('project-b')
            return Promise.resolve({ prompt_id: 'job-1' })
          })
          .mockResolvedValue({ prompt_id: 'job-2' })

        await app.queuePrompt(0, 5)

        expect(queuePrompt).toHaveBeenCalledOnce()
        expect(errorDialogOpen()).toBe(false)
      })

      it.for([
        {
          failure: 'another abort',
          error: () => new DOMException('Aborted', 'AbortError'),
        },
        { failure: 'a network failure', error: () => new Error('offline') },
      ])('still reports $failure as a failed run', async ({ error }) => {
        selectProject('project-a')
        prepareEmptyPromptQueue()
        vi.spyOn(api, 'queuePrompt').mockRejectedValue(error())

        await app.queuePrompt(0, 1)

        expect(errorDialogOpen()).toBe(true)
      })
    })

    function addSeedNode(graph: LGraph) {
      vi.mocked(executeWidgetsCallback).mockReset()
      const node = new LGraphNode('Seed')
      node.comfyClass = 'Seed'
      const seed = node.addWidget('number', 'seed', 0, () => {})
      seed.afterQueued = () => {
        seed.value = Number(seed.value) + 1
      }
      graph.add(node)
      return { node, seed }
    }

    function queueBatchStoppedToast(queued: number, requested: number) {
      return t('toastMessages.batchStoppedOnWorkflowChange', {
        queued,
        requested,
      })
    }

    it('stops a batch when the active workflow changes mid-batch, after submitting each item with its own widget values', async () => {
      prepareEmptyPromptQueue()
      vi.mocked(app.graphToPrompt).mockRestore()
      const { node } = addSeedNode(app.rootGraph)
      const otherWorkflow = new ComfyWorkflow({
        path: 'workflows/other.json',
        modified: 0,
        size: 0,
      })
      const seeds: unknown[] = []
      vi.spyOn(api, 'queuePrompt').mockImplementation((_number, data) => {
        seeds.push(data.output[String(node.id)].inputs.seed)
        if (seeds.length === 2) {
          useWorkflowStore().activeWorkflow = markLoaded(otherWorkflow)
        }
        return Promise.resolve({ prompt_id: `job-${seeds.length}` })
      })

      await expect(app.queuePrompt(0, 3)).resolves.toBe(true)

      expect(seeds).toEqual([0, 1])
    })

    it('advances widgets of the submitted workflow when another graph is shown during serialization', async () => {
      prepareEmptyPromptQueue()
      const queued = addSeedNode(app.rootGraph)
      const otherGraph = new LGraph()
      const other = addSeedNode(otherGraph)
      vi.spyOn(app, 'graphToPrompt').mockImplementation(async () => {
        Reflect.set(app, 'rootGraphInternal', otherGraph)
        return { output: {}, workflow: createWorkflowGraphData() }
      })
      const queuePrompt = vi
        .spyOn(api, 'queuePrompt')
        .mockResolvedValue({ prompt_id: 'job-1' })

      await expect(app.queuePrompt(0, 2)).resolves.toBe(true)

      expect(queuePrompt).toHaveBeenCalledOnce()
      expect(queued.seed.value).toBe(1)
      expect(other.seed.value).toBe(0)
    })

    it('pins a queued batch to the workflow active when it was queued, not the one active once authentication resolves', async () => {
      prepareEmptyPromptQueue()
      let serialized = 0
      vi.spyOn(app, 'graphToPrompt').mockImplementation(async () => {
        serialized++
        return { output: {}, workflow: createWorkflowGraphData() }
      })

      const otherWorkflow = new ComfyWorkflow({
        path: 'workflows/other.json',
        modified: 0,
        size: 0,
      })
      let resolveToken: (token: string) => void = () => {}
      vi.mocked(useAuthStore().getWorkspaceAuthToken).mockReturnValueOnce(
        new Promise((resolve) => {
          resolveToken = resolve
        }),
      )
      const submitted: string[] = []
      vi.spyOn(api, 'queuePrompt').mockImplementation(() => {
        submitted.push(`job-${submitted.length + 1}`)
        return Promise.resolve({ prompt_id: submitted[submitted.length - 1] })
      })

      const submission = app.queuePrompt(0, 2)
      await vi.waitFor(() =>
        expect(useAuthStore().getWorkspaceAuthToken).toHaveBeenCalledOnce(),
      )
      useWorkflowStore().activeWorkflow = markLoaded(otherWorkflow)
      resolveToken('workspace-token')

      await expect(submission).resolves.toBe(true)

      expect(submitted).toEqual([])
      expect(serialized).toBe(0)
      expect(useToast().warning).toHaveBeenCalledWith(
        t('toastMessages.batchStoppedOnWorkflowChange', {
          queued: 0,
          requested: 2,
        }),
      )
    })

    it.for([
      {
        load: 'an in-place reload of the queueing workflow',
        start: (workflow: ComfyWorkflow) =>
          app.loadGraphData(createWorkflowGraphData(), true, true, workflow),
      },
      {
        load: 'an API JSON import',
        start: () => app.loadApiJson({}, 'imported.json'),
      },
    ])('stops a batch while $load has not finished', async ({ start }) => {
      const workflow = prepareEmptyPromptQueue()
      useWorkflowStore().attachWorkflow(workflow)
      app.canvasElRef.value = document.createElement('canvas')
      let releaseHook!: () => void
      const hookHeld = new Promise<void>((resolve) => {
        releaseHook = resolve
      })
      let hookReached = false
      mockExtensionService.invokeExtensionsAsync.mockImplementation(
        async (hook: string) => {
          if (hook !== 'afterConfigureGraph') return
          hookReached = true
          await hookHeld
        },
      )
      let load: Promise<unknown> | undefined
      const queuePrompt = vi
        .spyOn(api, 'queuePrompt')
        .mockImplementation(async () => {
          load ??= start(workflow)
          await vi.waitFor(() => expect(hookReached).toBe(true))
          return { prompt_id: 'job-1' }
        })

      await expect(app.queuePrompt(0, 2)).resolves.toBe(true)

      try {
        expect(queuePrompt).toHaveBeenCalledOnce()
        expect(useToast().warning).toHaveBeenCalledWith(
          queueBatchStoppedToast(1, 2),
        )
      } finally {
        releaseHook()
        await load
      }
    })

    it('stops a batch when its queueing graph is reconfigured in place by a load that finishes before the next iteration runs', async () => {
      const workflow = prepareEmptyPromptQueue()
      useWorkflowStore().attachWorkflow(workflow)
      app.canvasElRef.value = document.createElement('canvas')
      let calls = 0
      const queuePrompt = vi
        .spyOn(api, 'queuePrompt')
        .mockImplementation(async () => {
          calls++
          if (calls === 1) {
            await app.loadGraphData(
              createWorkflowGraphData(),
              false,
              true,
              null,
            )
          }
          return { prompt_id: `job-${calls}` }
        })

      await expect(app.queuePrompt(0, 2)).resolves.toBe(true)

      expect(queuePrompt).toHaveBeenCalledOnce()
      expect(isGraphLoading(app.rootGraph)).toBe(false)
      expect(useToast().warning).toHaveBeenCalledWith(
        queueBatchStoppedToast(1, 2),
      )
    })

    it('refuses a prompt whose queueing graph reloads while widget serialization is suspended', async () => {
      const workflow = prepareEmptyPromptQueue()
      useWorkflowStore().attachWorkflow(workflow)
      app.canvasElRef.value = document.createElement('canvas')
      const queued = addSeedNode(app.rootGraph)
      let releaseSerialization!: () => void
      const serializationHeld = new Promise<void>((resolve) => {
        releaseSerialization = resolve
      })
      let serializationStarted = false
      vi.spyOn(app, 'graphToPrompt').mockImplementation(async () => {
        serializationStarted = true
        await serializationHeld
        return { output: {}, workflow: createWorkflowGraphData() }
      })
      const queuePrompt = vi.spyOn(api, 'queuePrompt')

      const submission = app.queuePrompt(0, 2)
      await vi.waitFor(() => expect(serializationStarted).toBe(true))
      await app.loadGraphData(createWorkflowGraphData(), false, false, workflow)
      releaseSerialization()

      await expect(submission).resolves.toBe(true)

      expect(queuePrompt).not.toHaveBeenCalled()
      expect(queued.seed.value).toBe(0)
      expect(useToast().warning).toHaveBeenCalledWith(
        queueBatchStoppedToast(0, 2),
      )
    })

    it('waits for workspace authentication before submitting the prompt', async () => {
      prepareEmptyPromptQueue()
      let resolveToken: (token: string) => void = () => {}
      vi.mocked(useAuthStore().getWorkspaceAuthToken).mockReturnValueOnce(
        new Promise((resolve) => {
          resolveToken = resolve
        }),
      )
      const queuePrompt = vi
        .spyOn(api, 'queuePrompt')
        .mockImplementation(() => {
          expect(api.authToken).toBe('workspace-token')
          return Promise.resolve({ prompt_id: 'job-1' })
        })

      const submission = app.queuePrompt(0)
      await vi.waitFor(() =>
        expect(useAuthStore().getWorkspaceAuthToken).toHaveBeenCalledOnce(),
      )
      expect(queuePrompt).not.toHaveBeenCalled()

      resolveToken('workspace-token')
      await expect(submission).resolves.toBe(true)
      expect(queuePrompt).toHaveBeenCalledOnce()
    })

    it('sends only the Desktop host credential, never a stored personal key', async () => {
      prepareEmptyPromptQueue()
      await startDesktopHostSession({
        getState: async () => ({ status: 'signed_in', userId: 'host-user' }),
        getWorkspaceToken: async () => 'host-token',
        requestSignIn: async () => ({
          status: 'signed_in',
          userId: 'host-user',
        }),
        signOut: async () => ({ status: 'signed_out' }),
        onChanged: () => () => {},
      })
      vi.mocked(useApiKeyAuthStore().getApiKey).mockReturnValue('stored-key')
      Object.assign(useApiKeyAuthStore(), { isAuthenticated: true })
      vi.mocked(useAuthStore().getWorkspaceAuthToken).mockResolvedValueOnce(
        'host-token',
      )
      const queuePrompt = vi
        .spyOn(api, 'queuePrompt')
        .mockImplementation(() => {
          expect(api.authToken).toBe('host-token')
          expect(api.apiKey).toBeUndefined()
          return Promise.resolve({ prompt_id: 'job-1' })
        })

      try {
        await expect(app.queuePrompt(0)).resolves.toBe(true)
        expect(queuePrompt).toHaveBeenCalledOnce()
      } finally {
        stopDesktopHostSession()
      }
    })

    it('waits for a workspace switch before selecting the billing context', async () => {
      prepareEmptyPromptQueue()
      let finishSwitch: () => void = () => {}
      vi.mocked(
        useTeamWorkspaceStore().waitForWorkspaceSwitch,
      ).mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishSwitch = () => {
              Object.assign(useTeamWorkspaceStore(), {
                activeWorkspaceId: 'workspace-b',
              })
              resolve()
            }
          }),
      )
      vi.mocked(useAuthStore().getWorkspaceAuthToken).mockResolvedValueOnce(
        'workspace-token-b',
      )
      const queuePrompt = vi
        .spyOn(api, 'queuePrompt')
        .mockImplementation(() => {
          expect(api.authToken).toBe('workspace-token-b')
          return Promise.resolve({ prompt_id: 'job-1' })
        })

      const submission = app.queuePrompt(0)
      await vi.waitFor(() =>
        expect(
          useTeamWorkspaceStore().waitForWorkspaceSwitch,
        ).toHaveBeenCalledOnce(),
      )

      expect(useAuthStore().getWorkspaceAuthToken).not.toHaveBeenCalled()
      expect(app.graphToPrompt).not.toHaveBeenCalled()
      expect(queuePrompt).not.toHaveBeenCalled()

      finishSwitch()
      await expect(submission).resolves.toBe(true)

      expect(useAuthStore().getWorkspaceAuthToken).toHaveBeenCalledOnce()
      expect(queuePrompt).toHaveBeenCalledOnce()
    })

    it('does not submit when an in-progress workspace switch fails', async () => {
      prepareEmptyPromptQueue()
      vi.mocked(
        useTeamWorkspaceStore().waitForWorkspaceSwitch,
      ).mockRejectedValueOnce(new Error('Token exchange failed'))
      const queuePrompt = vi.spyOn(api, 'queuePrompt')
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')

      await expect(app.queuePrompt(0)).resolves.toBe(false)

      expect(useAuthStore().getWorkspaceAuthToken).not.toHaveBeenCalled()
      expect(app.graphToPrompt).not.toHaveBeenCalled()
      expect(queuePrompt).not.toHaveBeenCalled()
      expect(showDialog).toHaveBeenCalledOnce()
    })

    it('uses a workspace initialized while local authentication is pending', async () => {
      vi.spyOn(distribution, 'isCloud', 'get').mockReturnValue(false)
      prepareEmptyPromptQueue()
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: null,
      })
      vi.mocked(useAuthStore().getWorkspaceAuthToken).mockImplementationOnce(
        async () => {
          Object.assign(useTeamWorkspaceStore(), {
            activeWorkspaceId: 'workspace-a',
          })
          return 'workspace-token'
        },
      )
      const queuePrompt = vi
        .spyOn(api, 'queuePrompt')
        .mockImplementation(() => {
          expect(api.authToken).toBe('workspace-token')
          return Promise.resolve({ prompt_id: 'job-1' })
        })

      await expect(app.queuePrompt(0)).resolves.toBe(true)

      expect(queuePrompt).toHaveBeenCalledOnce()
    })

    it('does not submit when a cloud workspace appears during authentication', async () => {
      vi.spyOn(distribution, 'isCloud', 'get').mockReturnValue(true)
      prepareEmptyPromptQueue()
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: null,
      })
      vi.mocked(useAuthStore().getWorkspaceAuthToken).mockImplementationOnce(
        async () => {
          Object.assign(useTeamWorkspaceStore(), {
            activeWorkspaceId: 'workspace-a',
          })
          return 'firebase-token'
        },
      )
      const queuePrompt = vi.spyOn(api, 'queuePrompt')
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')

      await expect(app.queuePrompt(0)).resolves.toBe(false)

      expect(queuePrompt).not.toHaveBeenCalled()
      expect(showDialog).toHaveBeenCalledOnce()
    })

    it('does not submit when the workspace changes during authentication', async () => {
      prepareEmptyPromptQueue()
      vi.mocked(useAuthStore().getWorkspaceAuthToken).mockImplementationOnce(
        async () => {
          Object.assign(useTeamWorkspaceStore(), {
            activeWorkspaceId: 'workspace-b',
          })
          return 'workspace-token-a'
        },
      )
      const queuePrompt = vi.spyOn(api, 'queuePrompt')
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')

      await expect(app.queuePrompt(0)).resolves.toBe(false)

      expect(queuePrompt).not.toHaveBeenCalled()
      expect(showDialog).toHaveBeenCalledOnce()
    })

    it('does not submit a prompt after the active workspace changes', async () => {
      prepareEmptyPromptQueue()
      let finishPromptBuild: () => void = () => {}
      vi.spyOn(app, 'graphToPrompt').mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishPromptBuild = () =>
              resolve({
                output: {},
                workflow: createWorkflowGraphData(),
              })
          }),
      )
      const queuePrompt = vi.spyOn(api, 'queuePrompt')
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')

      const submission = app.queuePrompt(0)
      await vi.waitFor(() => expect(app.graphToPrompt).toHaveBeenCalledOnce())
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: 'workspace-b',
      })
      finishPromptBuild()

      await expect(submission).resolves.toBe(false)
      expect(queuePrompt).not.toHaveBeenCalled()
      expect(showDialog).toHaveBeenCalledOnce()
    })

    it('does not fall back to an API key when workspace authentication fails', async () => {
      prepareEmptyPromptQueue()
      vi.mocked(useAuthStore().getWorkspaceAuthToken).mockResolvedValueOnce(
        undefined,
      )
      vi.mocked(useApiKeyAuthStore().getApiKey).mockReturnValueOnce('api-key')
      const queuePrompt = vi.spyOn(api, 'queuePrompt')
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')

      await expect(app.queuePrompt(0)).resolves.toBe(false)
      expect(queuePrompt).not.toHaveBeenCalled()
      expect(showDialog).toHaveBeenCalledOnce()
    })

    it('does not accept the API key when a Firebase session lost its workspace token', async () => {
      prepareEmptyPromptQueue()
      useAuthStore().currentUser = fromPartial({
        uid: 'firebase-user',
      })
      Object.assign(useApiKeyAuthStore(), { isAuthenticated: true })
      vi.mocked(useApiKeyAuthStore().getApiKey).mockReturnValue('api-key')
      vi.mocked(useAuthStore().getWorkspaceAuthToken).mockResolvedValueOnce(
        undefined,
      )
      const queuePrompt = vi.spyOn(api, 'queuePrompt')
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')

      await expect(app.queuePrompt(0)).resolves.toBe(false)
      expect(queuePrompt).not.toHaveBeenCalled()
      expect(showDialog).toHaveBeenCalledOnce()
    })

    it('does not accept the API key when a session-only SSO tab lost its workspace token', async () => {
      prepareEmptyPromptQueue()
      Object.assign(useAuthStore(), {
        sessionOnlyUser: { id: 'sso-user', email: 'sso@example.com' },
      })
      Object.assign(useApiKeyAuthStore(), { isAuthenticated: true })
      vi.mocked(useApiKeyAuthStore().getApiKey).mockReturnValue('api-key')
      vi.mocked(useAuthStore().getWorkspaceAuthToken).mockResolvedValueOnce(
        undefined,
      )
      const queuePrompt = vi.spyOn(api, 'queuePrompt')
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')

      await expect(app.queuePrompt(0)).resolves.toBe(false)
      expect(queuePrompt).not.toHaveBeenCalled()
      expect(showDialog).toHaveBeenCalledOnce()
    })

    it('submits with the validated API key when the key session has a workspace', async () => {
      prepareEmptyPromptQueue()
      Object.assign(useApiKeyAuthStore(), { isAuthenticated: true })
      vi.mocked(useApiKeyAuthStore().getApiKey).mockReturnValue(
        'comfyui-valid-key',
      )
      vi.mocked(useAuthStore().getWorkspaceAuthToken).mockResolvedValueOnce(
        undefined,
      )
      const queuePrompt = vi
        .spyOn(api, 'queuePrompt')
        .mockImplementation(() => {
          expect(api.apiKey).toBe('comfyui-valid-key')
          return Promise.resolve({ prompt_id: 'job-1' })
        })

      await expect(app.queuePrompt(0)).resolves.toBe(true)
      expect(queuePrompt).toHaveBeenCalledOnce()
    })

    it('does not submit after switching away and back to the same workspace', async () => {
      prepareEmptyPromptQueue()
      vi.mocked(useAuthStore().getWorkspaceAuthToken).mockResolvedValueOnce(
        'workspace-token',
      )
      let finishPromptBuild: () => void = () => {}
      vi.spyOn(app, 'graphToPrompt').mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishPromptBuild = () =>
              resolve({
                output: {},
                workflow: createWorkflowGraphData(),
              })
          }),
      )
      const queuePrompt = vi.spyOn(api, 'queuePrompt')
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')

      const submission = app.queuePrompt(0)
      await vi.waitFor(() => expect(app.graphToPrompt).toHaveBeenCalledOnce())
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: 'workspace-b',
        workspaceTransitionGeneration: 1,
      })
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: 'workspace-a',
        workspaceTransitionGeneration: 2,
      })
      finishPromptBuild()

      await expect(submission).resolves.toBe(false)
      expect(queuePrompt).not.toHaveBeenCalled()
      expect(showDialog).toHaveBeenCalledOnce()
    })

    it('preserves missing node packs when submitting a prompt', async () => {
      prepareEmptyPromptQueue()
      const missingNodesStore = useMissingNodesErrorStore()
      const executionErrorStore = useExecutionErrorStore()
      missingNodesStore.setMissingNodeTypes(rootGraphIdOf(app), [
        'test/UninstalledLiveNode',
      ])
      executionErrorStore.recordExecutionError(rootGraphIdOf(app), {
        prompt_id: 'previous-run',
        timestamp: 0,
        node_id: '1',
        node_type: 'Test',
        executed: [],
        exception_message: 'fail',
        exception_type: 'RuntimeError',
        traceback: [],
      })
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({
        prompt_id: 'job-1',
      })

      await app.queuePrompt(0)

      expect(
        missingNodesStore.missingNodesErrorFor(rootGraphIdOf(app))?.nodeTypes,
      ).toEqual(['test/UninstalledLiveNode'])
      expect(
        executionErrorStore.executionErrorFor(rootGraphIdOf(app)),
      ).toBeNull()
    })

    it('shows the error overlay for successful prompt responses with node errors', async () => {
      const graph = new LGraph()
      const workflow = new ComfyWorkflow({
        path: 'workflows/review.json',
        modified: 0,
        size: 0,
      })
      const promptOutput: ComfyApiWorkflow = {
        '1': {
          class_type: 'PreviewAny',
          inputs: {},
          _meta: { title: 'PreviewAny' },
        },
      }
      const nodeErrors: Record<string, NodeError> = {
        '1': {
          class_type: 'PreviewAny',
          dependent_outputs: ['1'],
          errors: [
            {
              type: 'required_input_missing',
              message: 'Required input is missing: source',
              details: '',
              extra_info: { input_name: 'source' },
            },
          ],
        },
      }
      Reflect.set(app, 'rootGraphInternal', graph)
      onTestFinished(attachLegacyUI(app))
      useCanvasStore().currentGraph = graph
      useWorkflowStore().activeWorkflow = markLoaded(workflow)
      vi.spyOn(app, 'graphToPrompt').mockResolvedValue({
        output: promptOutput,
        workflow: createWorkflowGraphData(),
      })
      vi.spyOn(api, 'dispatchCustomEvent').mockImplementation(() => true)
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({
        prompt_id: 'job-1',
        node_errors: nodeErrors,
      })

      await expect(app.queuePrompt(0)).resolves.toBe(false)

      const errorStore = useExecutionErrorStore()
      const executionStore = useExecutionStore()
      expect(errorStore.nodeErrorsFor(toRootGraphId(graph.id))).toEqual(
        nodeErrors,
      )
      expect(
        useErrorOverlayStore().isErrorOverlayOpenFor(toRootGraphId(graph.id)),
      ).toBe(true)
      expect(executionStore.queuedJobs['job-1']?.nodes).toEqual({ '1': false })
      expect(executionStore.jobIdToSessionWorkflowPath.get('job-1')).toBe(
        'workflows/review.json',
      )
      expect(mockCanvas.draw).toHaveBeenCalledWith(true, true)
    })

    it.for([
      {
        name: 'an accepted response with node errors',
        respond: (nodeErrors: Record<string, NodeError>) => ({
          prompt_id: 'job-1',
          node_errors: nodeErrors,
        }),
      },
      {
        name: 'a rejected submission',
        respond: (nodeErrors: Record<string, NodeError>) => {
          throw new PromptExecutionError(
            {
              node_errors: nodeErrors,
              error: {
                type: 'prompt_outputs_failed_validation',
                message: 'Prompt outputs failed validation',
                details: '',
              },
            },
            400,
          )
        },
      },
    ])(
      'records but does not open the overlay for $name after its workflow leaves the canvas',
      async ({ respond }) => {
        prepareEmptyPromptQueue()
        const queuedRootGraphId = rootGraphIdOf(app)
        const nodeErrors: Record<string, NodeError> = {
          '1': nodeError(
            [validationError('required_input_missing', 'source')],
            'PreviewAny',
          ),
        }
        vi.spyOn(api, 'queuePrompt').mockImplementation(async () => {
          useCanvasStore().currentGraph = new LGraph()
          return respond(nodeErrors)
        })

        await app.queuePrompt(0)

        expect([
          useExecutionErrorStore().nodeErrorsFor(queuedRootGraphId),
          useErrorOverlayStore().isErrorOverlayOpenFor(queuedRootGraphId),
        ]).toEqual([nodeErrors, false])
      },
    )

    function prepareSkippedOutputsRun() {
      prepareEmptyPromptQueue()
      const workflow = useWorkflowStore().activeWorkflow
      if (!workflow) throw new Error('Expected an active workflow')
      const graphId = '11111111-1111-4111-8111-111111111111'
      workflow.changeTracker.activeState = {
        ...createWorkflowGraphData(),
        id: graphId,
      }
      Object.assign(useWorkflowStore(), { openWorkflows: [workflow] })
      const executionStore = useExecutionStore()
      const errorStore = useExecutionErrorStore()
      executionStore.bindExecutionEvents()
      onTestFinished(() => executionStore.unbindExecutionEvents())
      const skippedErrors = {
        '9': nodeError(
          [validationError('required_input_missing', 'images')],
          'SaveImage',
        ),
      }
      const socket: EventTarget = api
      function dispatchSkippedOutputs(jobId: string) {
        executionStore.registerJobWorkflowIdMapping(jobId, graphId)
        socket.dispatchEvent(
          new CustomEvent('prompt_outputs_skipped', {
            detail: { prompt_id: jobId, node_errors: skippedErrors },
          }),
        )
      }
      return { errorStore, skippedErrors, dispatchSkippedOutputs }
    }

    it('keeps skipped-output errors that arrive before the submission response', async () => {
      const { errorStore, skippedErrors, dispatchSkippedOutputs } =
        prepareSkippedOutputsRun()
      vi.spyOn(api, 'queuePrompt').mockImplementation(async () => {
        dispatchSkippedOutputs('job-1')
        return { prompt_id: 'job-1', node_errors: {} }
      })

      await app.queuePrompt(0)

      expect(errorStore.nodeErrorsFor(rootGraphIdOf(app))).toEqual(
        skippedErrors,
      )
      expect(
        useErrorOverlayStore().isErrorOverlayOpenFor(rootGraphIdOf(app)),
      ).toBe(true)
    })

    it("drops an older job's skipped-output errors when a newer submission comes back clean", async () => {
      const { errorStore, dispatchSkippedOutputs } = prepareSkippedOutputsRun()
      vi.spyOn(api, 'queuePrompt')
        .mockResolvedValueOnce({ prompt_id: 'job-a', node_errors: {} })
        .mockImplementationOnce(async () => {
          dispatchSkippedOutputs('job-a')
          return { prompt_id: 'job-b', node_errors: {} }
        })
      await app.queuePrompt(0)

      await expect(app.queuePrompt(0)).resolves.toBe(true)

      expect(errorStore.nodeErrorsFor(rootGraphIdOf(app))).toBeNull()
    })

    it('stores workflow telemetry metadata for every accepted batch submission', async () => {
      prepareEmptyPromptQueue()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackExecutionOutcome: vi.fn() })
      setTelemetryRegistry(registry)
      vi.spyOn(api, 'queuePrompt')
        .mockResolvedValueOnce({
          prompt_id: 'job-1',
        })
        .mockResolvedValueOnce({
          prompt_id: 'job-2',
        })

      try {
        await app.queuePrompt(0, 2, {
          intent: { trigger_source: 'button' },
        })

        expect(useExecutionStore().queuedJobs['job-1']).toMatchObject({
          workflowExecutionIntent: {
            trigger_source: 'button',
          },
          workflowContext: {
            workflow_type: 'custom',
            view_mode: 'graph',
            execution_scope: 'full',
            total_node_count: 0,
            executable_node_count: 0,
            custom_node_count: 0,
            api_node_count: 0,
            subgraph_count: 0,
          },
        })
        expect(useExecutionStore().queuedJobs['job-2']).toMatchObject({
          workflowExecutionIntent: {
            trigger_source: 'button',
          },
        })
      } finally {
        setTelemetryRegistry(null)
      }
    })

    it('redraws and refreshes the queue UI once after submitting a batch', async () => {
      prepareEmptyPromptQueue()
      const queuePrompt = vi
        .spyOn(api, 'queuePrompt')
        .mockResolvedValueOnce({ prompt_id: 'job-1' })
        .mockResolvedValueOnce({ prompt_id: 'job-2' })
      let resolveUpdate!: () => void
      const updateQueue = vi.spyOn(app.ui.queue, 'update').mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveUpdate = resolve
          }),
      )

      // The queue UI refresh is fire-and-forget: queuePrompt resolves while the
      // update is still pending, having already redrawn the canvas once.
      await app.queuePrompt(0, 2)

      expect(updateQueue).toHaveBeenCalledOnce()
      expect(queuePrompt).toHaveBeenCalledTimes(2)
      expect(mockCanvas.draw).toHaveBeenCalledOnce()

      // Settle the detached update so the test leaves no pending promise.
      resolveUpdate()
    })

    it('attributes a queued job to the mode and search snapshot captured when submission started', async () => {
      prepareEmptyPromptQueue()
      const workflow = useWorkflowStore().activeWorkflow
      assert.exists(workflow, 'Expected an active workflow')
      workflow.size = -1
      workflow.activeMode = 'graph'
      workflow.searchId = 'search-initial'
      workflow.searchSessionId = 'session-initial'
      workflow.templateName = 'flux_initial'

      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackExecutionOutcome: vi.fn() })
      setTelemetryRegistry(registry)

      let finishPromptBuild: () => void = () => {}
      vi.spyOn(app, 'graphToPrompt').mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishPromptBuild = () =>
              resolve({
                output: {},
                workflow: createWorkflowGraphData(),
              })
          }),
      )
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({
        prompt_id: 'job-1',
      })

      try {
        const submission = app.queuePrompt(0)
        await vi.waitFor(() => expect(app.graphToPrompt).toHaveBeenCalledOnce())

        workflow.activeMode = 'app'
        workflow.searchId = 'search-mutated'
        workflow.searchSessionId = 'session-mutated'
        workflow.templateName = 'flux_mutated'
        finishPromptBuild()
        await expect(submission).resolves.toBe(true)

        expect(useExecutionStore().queuedJobs['job-1']).toMatchObject({
          viewMode: 'graph',
          isAppMode: false,
          workflowContext: {
            view_mode: 'graph',
          },
          executionSnapshot: {
            workflow_name: 'flux_initial',
            is_template: true,
            is_app: false,
            is_app_mode: false,
            search_id: 'search-initial',
            search_session_id: 'session-initial',
          },
        })
      } finally {
        setTelemetryRegistry(null)
      }
    })

    it('still registers job ownership when snapshot collection throws during queuePrompt', async () => {
      prepareEmptyPromptQueue()
      const workflow = useWorkflowStore().activeWorkflow
      assert.exists(workflow, 'Expected an active workflow')
      workflow.activeMode = 'graph'

      vi.spyOn(
        useWorkflowTemplatesStore(),
        'isKnownTemplateName',
      ).mockImplementation(() => {
        throw new Error('template lookup unavailable')
      })
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({
        prompt_id: 'job-1',
      })

      await expect(app.queuePrompt(0)).resolves.toBe(true)

      expect(useExecutionStore().queuedJobs['job-1']).toMatchObject({
        workflow,
        viewMode: 'graph',
        isAppMode: false,
      })
      expect(
        useExecutionStore().queuedJobs['job-1']?.executionSnapshot,
      ).toBeNull()
    })

    it('defers execution_success until queuePrompt stores its snapshot and restores immediate emission after submission settles', async () => {
      prepareEmptyPromptQueue()
      const workflow = useWorkflowStore().activeWorkflow
      assert.exists(workflow, 'Expected an active workflow')
      workflow.size = -1
      workflow.activeMode = 'graph'
      workflow.searchId = 'search-race-1'
      workflow.searchSessionId = 'session-race-1'
      workflow.templateName = 'flux_race'

      const trackExecutionSuccess = vi.fn()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackExecutionSuccess })
      setTelemetryRegistry(registry)
      onTestFinished(() => setTelemetryRegistry(null))

      const executionStore = useExecutionStore()
      executionStore.bindExecutionEvents()
      onTestFinished(() => executionStore.unbindExecutionEvents())
      vi.mocked(api.dispatchCustomEvent).mockRestore()

      vi.spyOn(api, 'queuePrompt').mockImplementation(async () => {
        api.dispatchCustomEvent('execution_start', {
          prompt_id: 'job-1',
          timestamp: 0,
        })
        api.dispatchCustomEvent('execution_success', {
          prompt_id: 'job-1',
          timestamp: 0,
        })
        expect(trackExecutionSuccess).not.toHaveBeenCalled()
        return { prompt_id: 'job-1' }
      })

      await expect(app.queuePrompt(0)).resolves.toBe(true)

      expect(trackExecutionSuccess).toHaveBeenCalledExactlyOnceWith({
        jobId: 'job-1',
        workflow_name: 'flux_race',
        is_template: true,
        is_app: false,
        is_app_mode: false,
        search_id: 'search-race-1',
        search_session_id: 'session-race-1',
      })

      api.dispatchCustomEvent('execution_start', {
        prompt_id: 'job-2',
        timestamp: 0,
      })
      api.dispatchCustomEvent('execution_success', {
        prompt_id: 'job-2',
        timestamp: 0,
      })

      expect(trackExecutionSuccess).toHaveBeenCalledTimes(2)
      expect(trackExecutionSuccess).toHaveBeenLastCalledWith({
        jobId: 'job-2',
      })
    })

    it('tracks a missing prompt acknowledgment as a submission failure', async () => {
      prepareEmptyPromptQueue()
      const trackExecutionOutcome = vi.fn()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackExecutionOutcome })
      setTelemetryRegistry(registry)
      const now = vi.spyOn(performance, 'now').mockReturnValue(42)
      vi.spyOn(api, 'queuePrompt').mockImplementation(async () => {
        now.mockReturnValue(62)
        return {}
      })

      try {
        await app.queuePrompt(0)

        expect(trackExecutionOutcome).toHaveBeenCalledExactlyOnceWith({
          startTime: 42,
          endTime: 62,
          success: false,
          failureReason: 'submission_failed',
          trigger_source: 'unknown',
          workflowContext: {
            workflow_type: 'custom',
            view_mode: 'graph',
            execution_scope: 'full',
            total_node_count: 0,
            executable_node_count: 0,
            custom_node_count: 0,
            api_node_count: 0,
            subgraph_count: 0,
          },
        })
      } finally {
        now.mockRestore()
        setTelemetryRegistry(null)
      }
    })

    it('tracks a rejected queue request at the submission stage', async () => {
      prepareEmptyPromptQueue()
      const trackExecutionOutcome = vi.fn()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackExecutionOutcome })
      setTelemetryRegistry(registry)
      const now = vi.spyOn(performance, 'now').mockReturnValue(42)
      vi.spyOn(api, 'queuePrompt').mockImplementation(async () => {
        now.mockReturnValue(62)
        throw new PromptExecutionError({
          error: {
            type: 'prompt_no_outputs',
            message: 'Prompt has no outputs',
            details: '',
          },
        })
      })

      try {
        await app.queuePrompt(0)

        expect(trackExecutionOutcome).toHaveBeenCalledExactlyOnceWith({
          startTime: 42,
          endTime: 62,
          success: false,
          failureReason: 'submission_rejected',
          trigger_source: 'unknown',
          workflowContext: {
            workflow_type: 'custom',
            view_mode: 'graph',
            execution_scope: 'full',
            total_node_count: 0,
            executable_node_count: 0,
            custom_node_count: 0,
            api_node_count: 0,
            subgraph_count: 0,
          },
        })
      } finally {
        now.mockRestore()
        setTelemetryRegistry(null)
      }
    })

    it('explains a run refused in the default project instead of the access dialog', async () => {
      prepareEmptyPromptQueue()
      vi.spyOn(api, 'queuePrompt').mockRejectedValue(
        new PromptExecutionError(
          {
            error: {
              type: 'DEFAULT_PROJECT_RUN_NOT_PERMITTED',
              code: 'default_project_run_not_permitted',
              message: 'Run refused',
            },
          },
          403,
        ),
      )
      const showErrorDialog = vi.spyOn(useDialogStore(), 'showDialog')

      await app.queuePrompt(0)

      expect(useToast().toasts).toEqual([
        expect.objectContaining({ kind: 'warning' }),
      ])
      expect(showErrorDialog).not.toHaveBeenCalled()
      expect(
        useExecutionErrorStore().promptErrorFor(rootGraphIdOf(app)),
      ).toBeNull()
    })

    it('falls back to the error panel when the subscription dialog cannot open', async () => {
      prepareEmptyPromptQueue()
      vi.spyOn(api, 'queuePrompt').mockRejectedValue(
        new PromptExecutionError({
          error: {
            type: 'CLOUD_SUBSCRIPTION_REQUIRED',
            message: 'A cloud subscription is required',
            details: '',
          },
        }),
      )
      vi.mocked(
        useBillingDialogs().showSubscriptionRequiredDialog,
      ).mockResolvedValueOnce(false)

      await app.queuePrompt(0)

      expect(
        useBillingDialogs().showSubscriptionRequiredDialog,
      ).toHaveBeenCalledExactlyOnceWith({
        reason: 'subscription_required',
        runRefused: true,
        creditsLocked: false,
        refusalType: 'CLOUD_SUBSCRIPTION_REQUIRED',
      })
      expect(
        useExecutionErrorStore().promptErrorFor(rootGraphIdOf(app)),
      ).toMatchObject({
        type: 'CLOUD_SUBSCRIPTION_REQUIRED',
      })
    })

    it.for([
      { enabled: true, dialogCount: 1 },
      { enabled: false, dialogCount: 0 },
    ])(
      'routes a served subscription refusal with new billing UX enabled=$enabled',
      async ({ enabled, dialogCount }) => {
        prepareEmptyPromptQueue()
        useRemoteConfigStore().acceptConfig(
          { billing_new_ux_enabled: enabled },
          false,
        )
        const refusal = {
          type: 'PAYMENT_REQUIRED',
          message: 'Run refused',
          details: '',
          reason: 'subscription_inactive',
        }
        vi.spyOn(api, 'queuePrompt').mockRejectedValue(
          new PromptExecutionError({ error: refusal, node_errors: {} }),
        )
        vi.mocked(
          useBillingDialogs().showSubscriptionRequiredDialog,
        ).mockResolvedValueOnce(true)

        await app.queuePrompt(0)

        expect(
          useBillingDialogs().showSubscriptionRequiredDialog,
        ).toHaveBeenCalledTimes(dialogCount)
      },
    )

    it.for([
      { cloud: true, enabled: true, reason: 'manual_block' },
      { cloud: true, enabled: false, reason: undefined },
      { cloud: false, enabled: true, reason: undefined },
    ])(
      'retains a served run-block reason with cloud=$cloud and new billing UX enabled=$enabled',
      async ({ cloud, enabled, reason }) => {
        vi.spyOn(distribution, 'isCloud', 'get').mockReturnValue(cloud)
        prepareEmptyPromptQueue()
        useRemoteConfigStore().acceptConfig(
          { billing_new_ux_enabled: enabled },
          false,
        )
        vi.spyOn(api, 'queuePrompt').mockRejectedValue(
          new PromptExecutionError({
            error: {
              type: 'PAYMENT_REQUIRED',
              message: 'Run refused',
              details: '',
              reason: 'manual_block',
            },
            node_errors: {},
          }),
        )

        await app.queuePrompt(0)

        expect(
          useExecutionErrorStore().promptErrorFor(rootGraphIdOf(app)),
        ).toEqual({
          type: 'PAYMENT_REQUIRED',
          message: 'Run refused',
          details: '',
          reason,
        })
      },
    )

    it('reports no refusal type when the server sent none', async () => {
      prepareEmptyPromptQueue()
      vi.spyOn(api, 'queuePrompt').mockRejectedValue(
        new PromptExecutionError({
          error: 'Subscription required to queue workflows',
          node_errors: {},
        }),
      )
      vi.mocked(
        useBillingDialogs().showSubscriptionRequiredDialog,
      ).mockResolvedValueOnce(true)

      await app.queuePrompt(0)

      expect(
        useBillingDialogs().showSubscriptionRequiredDialog,
      ).toHaveBeenCalledExactlyOnceWith({
        reason: 'subscription_required',
        runRefused: true,
        creditsLocked: false,
      })
    })

    it('tells the subscription dialog when the refused account holds locked credits', async () => {
      prepareEmptyPromptQueue()
      const refusal = {
        type: 'CLOUD_SUBSCRIPTION_REQUIRED',
        message:
          'A cloud subscription is required to use your credits on cloud.',
        details: '',
        credits_locked: true,
      }
      vi.spyOn(api, 'queuePrompt').mockRejectedValue(
        new PromptExecutionError({ error: refusal, node_errors: {} }),
      )
      vi.mocked(
        useBillingDialogs().showSubscriptionRequiredDialog,
      ).mockResolvedValueOnce(true)

      await app.queuePrompt(0)

      expect(
        useBillingDialogs().showSubscriptionRequiredDialog,
      ).toHaveBeenCalledExactlyOnceWith({
        reason: 'subscription_required',
        runRefused: true,
        creditsLocked: true,
        refusalType: 'CLOUD_SUBSCRIPTION_REQUIRED',
      })
    })

    it('tells the subscription dialog when free runs need Google sign-in', async () => {
      prepareEmptyPromptQueue()
      const refusal = {
        type: 'CLOUD_SUBSCRIPTION_REQUIRED',
        message: 'A cloud subscription is required to queue workflows.',
        details: '',
        credits_locked: false,
        reason: 'google_sign_in_required',
      }
      vi.spyOn(api, 'queuePrompt').mockRejectedValue(
        new PromptExecutionError({ error: refusal, node_errors: {} }),
      )
      vi.mocked(
        useBillingDialogs().showSubscriptionRequiredDialog,
      ).mockResolvedValueOnce(true)

      await app.queuePrompt(0)

      expect(
        useBillingDialogs().showSubscriptionRequiredDialog,
      ).toHaveBeenCalledExactlyOnceWith({
        reason: 'subscription_required',
        runRefused: true,
        creditsLocked: false,
        refusalType: 'CLOUD_SUBSCRIPTION_REQUIRED',
        googleSignInRequired: true,
      })
    })

    it('still reports a rejected submission once the dialog takes over', async () => {
      prepareEmptyPromptQueue()
      vi.spyOn(api, 'queuePrompt').mockRejectedValue(
        new PromptExecutionError({
          error: {
            type: 'CLOUD_SUBSCRIPTION_REQUIRED',
            message: 'You have enough credits for this workflow',
            details: '',
          },
          node_errors: {},
        }),
      )
      vi.mocked(
        useBillingDialogs().showSubscriptionRequiredDialog,
      ).mockResolvedValueOnce(true)

      await expect(app.queuePrompt(0)).resolves.toBe(false)

      expect(
        useBillingDialogs().showSubscriptionRequiredDialog,
      ).toHaveBeenCalledExactlyOnceWith({
        reason: 'subscription_required',
        runRefused: true,
        creditsLocked: false,
        refusalType: 'CLOUD_SUBSCRIPTION_REQUIRED',
      })
      expect(
        useExecutionErrorStore().promptErrorFor(rootGraphIdOf(app)),
      ).toBeNull()
    })

    it('asks for a reload instead of an error when the deployment moved to another release', async () => {
      prepareEmptyPromptQueue()
      vi.spyOn(api, 'queuePrompt').mockRejectedValue(
        new PromptExecutionError(
          {
            error: {
              type: 'RELEASE_CHANGED',
              message: 'The deployment moved to another release.',
              release_id: 'r-3',
            },
          },
          409,
        ),
      )

      await expect(app.queuePrompt(0)).resolves.toBe(false)

      expect(useToast().toasts.map((toast) => toast.title)).toEqual([
        'Runs now go to a different version. Reload to run on it.',
      ])
      expect(
        useExecutionErrorStore().promptErrorFor(rootGraphIdOf(app)),
      ).toBeNull()
      expect(
        useExecutionErrorStore().nodeErrorsFor(rootGraphIdOf(app)),
      ).toBeNull()
    })

    it('handles any other 409 as before', async () => {
      prepareEmptyPromptQueue()
      vi.spyOn(api, 'queuePrompt').mockRejectedValue(
        new PromptExecutionError(
          {
            error: { type: 'conflict', message: 'Busy', details: '' },
            node_errors: {},
          },
          409,
        ),
      )

      await app.queuePrompt(0)

      expect(useToast().toasts).toEqual([])
      expect(
        useExecutionErrorStore().promptErrorFor(rootGraphIdOf(app)),
      ).toMatchObject({
        type: 'conflict',
      })
    })

    it.for([
      {
        name: 'a top-level message',
        response: { message: 'failed to process user authentication' },
        expected: 'failed to process user authentication',
      },
      { name: 'an empty body', response: {}, expected: 'HTTP 500' },
    ])(
      'surfaces a refused run whose body has $name instead of dropping it',
      async ({ response, expected }) => {
        prepareEmptyPromptQueue()
        vi.spyOn(api, 'queuePrompt').mockRejectedValue(
          new PromptExecutionError(response, 500),
        )

        await app.queuePrompt(0)

        expect(
          useExecutionErrorStore().promptErrorFor(rootGraphIdOf(app)),
        ).toMatchObject({
          type: 'server_error',
          message: expected,
        })
      },
    )

    it('records a rejected submission on the graph that queued it, not the graph shown when it returns', async () => {
      prepareEmptyPromptQueue()
      const queuedRootGraphId = rootGraphIdOf(app)
      const executionErrorStore = useExecutionErrorStore()
      let rejectQueue: (error: PromptExecutionError) => void = () => {}
      vi.spyOn(api, 'queuePrompt').mockImplementation(
        () =>
          new Promise((_, reject) => {
            rejectQueue = reject
          }),
      )

      const submission = app.queuePrompt(0)
      await vi.waitFor(() => expect(api.queuePrompt).toHaveBeenCalledOnce())
      const shownGraph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', shownGraph)
      rejectQueue(
        new PromptExecutionError({
          error: {
            type: 'prompt_no_outputs',
            message: 'Prompt has no outputs',
            details: '',
          },
        }),
      )

      await expect(submission).resolves.toBe(true)
      expect(
        executionErrorStore.promptErrorFor(queuedRootGraphId),
      ).toMatchObject({ type: 'prompt_no_outputs' })
      expect(
        executionErrorStore.promptErrorFor(toRootGraphId(shownGraph.id)),
      ).toBeNull()
    })

    it('rescans the graph that queued a missing node refusal, not the graph shown when it returns', async () => {
      prepareEmptyPromptQueue()
      const queuedRootGraphId = rootGraphIdOf(app)
      let rejectQueue: (error: PromptExecutionError) => void = () => {}
      vi.spyOn(api, 'queuePrompt').mockImplementation(
        () =>
          new Promise((_, reject) => {
            rejectQueue = reject
          }),
      )
      const addUnregisteredNode = (graph: LGraph, type: string) => {
        const node = new LGraphNode(type)
        node.type = type
        graph.add(node)
      }

      const submission = app.queuePrompt(0)
      await vi.waitFor(() => expect(api.queuePrompt).toHaveBeenCalledOnce())
      addUnregisteredNode(app.rootGraph, 'QueuedMissingNode')
      const shownGraph = new LGraph()
      addUnregisteredNode(shownGraph, 'ShownMissingNode')
      Reflect.set(app, 'rootGraphInternal', shownGraph)
      rejectQueue(
        new PromptExecutionError({
          error: {
            type: 'missing_node_type',
            message: 'Node type not found',
            details: '',
          },
        }),
      )
      await submission

      const missingNodesStore = useMissingNodesErrorStore()
      expect({
        queued: missingNodesStore
          .missingNodesErrorFor(queuedRootGraphId)
          ?.nodeTypes.map((nodeType) =>
            typeof nodeType === 'string' ? nodeType : nodeType.type,
          ),
        shown: missingNodesStore.missingNodesErrorFor(
          toRootGraphId(shownGraph.id),
        ),
      }).toEqual({ queued: ['QueuedMissingNode'], shown: null })
    })

    it('records a late successful response on the graph that queued it, not the graph shown when it returns', async () => {
      prepareEmptyPromptQueue()
      const queuedRootGraphId = rootGraphIdOf(app)
      const nodeErrors = {
        '1': nodeError([validationError('required_input_missing', 'clip')]),
      }
      let resolveQueue: (value: {
        prompt_id: string
        node_errors: Record<string, NodeError>
      }) => void = () => {}
      vi.spyOn(api, 'queuePrompt').mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveQueue = resolve
          }),
      )

      const submission = app.queuePrompt(0)
      await vi.waitFor(() => expect(api.queuePrompt).toHaveBeenCalledOnce())
      const shownGraph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', shownGraph)
      resolveQueue({ prompt_id: 'job-late', node_errors: nodeErrors })
      await submission

      const executionErrorStore = useExecutionErrorStore()
      expect({
        queued: executionErrorStore.nodeErrorsFor(queuedRootGraphId),
        shown: executionErrorStore.nodeErrorsFor(toRootGraphId(shownGraph.id)),
      }).toEqual({ queued: nodeErrors, shown: null })
    })

    it('drops a late response for a queueing graph that was cleared and keeps the overlay of the graph shown', async () => {
      prepareEmptyPromptQueue()
      const queueingGraph = app.rootGraph
      useWorkflowStore().activeWorkflow?.releaseGraph()
      Reflect.set(app, 'rootGraphInternal', queueingGraph)
      const clearedRootGraphId = rootGraphIdOf(app)
      let resolveQueue: (value: {
        prompt_id: string
        node_errors: Record<string, NodeError>
      }) => void = () => {}
      vi.spyOn(api, 'queuePrompt').mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveQueue = resolve
          }),
      )

      const submission = app.queuePrompt(0)
      await vi.waitFor(() => expect(api.queuePrompt).toHaveBeenCalledOnce())
      app.clean()
      const executionErrorStore = useExecutionErrorStore()
      useErrorOverlayStore().showErrorOverlay(rootGraphIdOf(app))
      resolveQueue({
        prompt_id: 'job-stale',
        node_errors: {
          '1': nodeError([validationError('required_input_missing', 'clip')]),
        },
      })
      await submission

      expect({
        clearedErrors: executionErrorStore.nodeErrorsFor(clearedRootGraphId),
        overlayOnShown: useErrorOverlayStore().isErrorOverlayOpenFor(
          rootGraphIdOf(app),
        ),
      }).toEqual({ clearedErrors: null, overlayOnShown: true })
    })

    it('tracks prompt construction failures at the submission stage', async () => {
      prepareEmptyPromptQueue()
      const trackExecutionOutcome = vi.fn()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackExecutionOutcome })
      setTelemetryRegistry(registry)
      const now = vi.spyOn(performance, 'now').mockReturnValue(42)
      vi.spyOn(app, 'graphToPrompt').mockImplementation(async () => {
        now.mockReturnValue(62)
        throw new Error('Prompt construction failed')
      })

      try {
        await expect(app.queuePrompt(0)).rejects.toThrow(
          'Prompt construction failed',
        )
        expect(trackExecutionOutcome).toHaveBeenCalledExactlyOnceWith({
          startTime: 42,
          endTime: 62,
          success: false,
          failureReason: 'prompt_build_failed',
          trigger_source: 'unknown',
        })
      } finally {
        now.mockRestore()
        setTelemetryRegistry(null)
      }
    })

    it('reports prompt construction failures with an id-free fingerprint', async () => {
      prepareEmptyPromptQueue()
      const failure = new Error(
        'No link found in parent graph for id [632] slot [0] images',
      )
      vi.spyOn(app, 'graphToPrompt').mockRejectedValue(failure)

      await expect(app.queuePrompt(0)).rejects.toBe(failure)
      expect(reportError).toHaveBeenCalledWith(failure, {
        surface: 'graph',
        errorType: 'error_building_prompt',
        fingerprint: [
          'error_building_prompt',
          'Error',
          'No link found in parent graph for id [] slot []',
        ],
        logToConsole: false,
      })
    })

    it('stores execution intent when workflow context collection fails', async () => {
      prepareEmptyPromptQueue()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackExecutionOutcome: vi.fn() })
      setTelemetryRegistry(registry)
      vi.spyOn(
        executionContextUtils,
        'getExecutionContext',
      ).mockImplementationOnce(() => {
        throw new Error('Context unavailable')
      })
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({
        prompt_id: 'job-1',
      })

      try {
        await app.queuePrompt(0, 1, {
          intent: { trigger_source: 'button' },
        })

        expect(useExecutionStore().queuedJobs['job-1']).toMatchObject({
          workflowExecutionIntent: {
            trigger_source: 'button',
          },
        })
        expect(
          useExecutionStore().queuedJobs['job-1']?.workflowContext,
        ).toBeUndefined()
      } finally {
        setTelemetryRegistry(null)
      }
    })

    it('normalizes runtime queue intent from extension callers', async () => {
      prepareEmptyPromptQueue()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackExecutionOutcome: vi.fn() })
      setTelemetryRegistry(registry)
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({
        prompt_id: 'job-1',
      })

      try {
        await Reflect.apply(app.queuePrompt, app, [
          0,
          1,
          {
            intent: {
              trigger_source: 'private-workflow-name',
            },
          },
        ])

        expect(
          useExecutionStore().queuedJobs['job-1']?.workflowExecutionIntent,
        ).toEqual({
          trigger_source: 'unknown',
        })
      } finally {
        setTelemetryRegistry(null)
      }
    })

    it('preserves legacy partial execution calls from extensions', async () => {
      prepareEmptyPromptQueue()
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({
        prompt_id: 'job-1',
      })
      const queueNodeIds = [createNodeExecutionId([1])]

      await app.queuePrompt(0, 1, queueNodeIds)

      expect(api.queuePrompt).toHaveBeenCalledWith(
        0,
        expect.anything(),
        expect.objectContaining({
          partialExecutionTargets: queueNodeIds,
        }),
      )
    })

    it('skips workflow context collection without telemetry', async () => {
      prepareEmptyPromptQueue()
      const getExecutionContext = vi.spyOn(
        executionContextUtils,
        'getExecutionContext',
      )
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({
        prompt_id: 'job-1',
      })

      await app.queuePrompt(0)

      expect(getExecutionContext).not.toHaveBeenCalled()
    })

    it('retains workflow telemetry metadata when the queue UI refresh fails', async () => {
      prepareEmptyPromptQueue()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackExecutionOutcome: vi.fn() })
      setTelemetryRegistry(registry)
      vi.spyOn(api, 'queuePrompt').mockResolvedValue({
        prompt_id: 'job-1',
      })
      const refreshError = new Error('Queue UI refresh failed')
      vi.spyOn(app.ui.queue, 'update').mockRejectedValue(refreshError)

      try {
        await app.queuePrompt(0, 1, {
          intent: { trigger_source: 'button' },
        })
        expect(useExecutionStore().queuedJobs['job-1']).toMatchObject({
          workflowExecutionIntent: {
            trigger_source: 'button',
          },
        })
        expect(reportError).toHaveBeenCalledWith(refreshError, {
          surface: 'graph',
          errorType: 'queue_ui_update_failure',
        })
      } finally {
        setTelemetryRegistry(null)
      }
    })

    it('preserves a failed result when prompt errors include an empty node error record', async () => {
      prepareEmptyPromptQueue()
      vi.spyOn(api, 'queuePrompt').mockRejectedValue(
        new PromptExecutionError({
          node_errors: {},
          error: {
            type: 'prompt_no_outputs',
            message: 'Prompt has no outputs',
            details: '',
          },
        }),
      )

      await expect(app.queuePrompt(0)).resolves.toBe(false)

      const errorStore = useExecutionErrorStore()
      expect(errorStore.nodeErrorsFor(rootGraphIdOf(app))).toBeNull()
      expect(errorStore.promptErrorFor(rootGraphIdOf(app))).toMatchObject({
        type: 'prompt_no_outputs',
      })
    })

    it('surfaces governance 403 node errors without an access dialog', async () => {
      prepareEmptyPromptQueue()
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')
      const nodeErrors: Record<string, NodeError> = {
        '1': {
          class_type: 'KlingImage2VideoNode',
          dependent_outputs: [],
          errors: [
            {
              type: 'PARTNER_NODE_DISABLED',
              message: 'This node has been disabled by your workspace policy.',
              details: '',
              extra_info: { provider: 'kling' },
            },
          ],
        },
      }
      vi.spyOn(api, 'queuePrompt').mockRejectedValue(
        new PromptExecutionError(
          {
            node_errors: nodeErrors,
            error: {
              type: 'PARTNER_NODE_DISABLED',
              message: 'Workspace policy denied one or more partner nodes',
              details: '',
            },
          },
          403,
        ),
      )

      await expect(app.queuePrompt(0)).resolves.toBe(false)

      expect(
        useExecutionErrorStore().nodeErrorsFor(rootGraphIdOf(app)),
      ).toEqual(nodeErrors)
      expect(
        useErrorOverlayStore().isErrorOverlayOpenFor(rootGraphIdOf(app)),
      ).toBe(true)
      expect(showDialog).not.toHaveBeenCalled()
    })

    it('keeps the access dialog for unrelated 403 responses', async () => {
      prepareEmptyPromptQueue()
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')
      vi.spyOn(api, 'queuePrompt').mockRejectedValue(
        new PromptExecutionError(
          {
            error: {
              type: 'access_denied',
              message: 'This workspace cannot run prompts',
              details: '',
            },
          },
          403,
        ),
      )

      await expect(app.queuePrompt(0)).resolves.toBe(true)

      expect(showDialog).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'global-error' }),
      )
      expect(
        useExecutionErrorStore().nodeErrorsFor(rootGraphIdOf(app)),
      ).toBeNull()
    })

    it('keeps the access dialog for a middleware 403 body with a null error', async () => {
      prepareEmptyPromptQueue()
      const showDialog = vi.spyOn(useDialogStore(), 'showDialog')
      vi.spyOn(api, 'queuePrompt').mockRejectedValue(
        new PromptExecutionError({ error: null }, 403),
      )

      await expect(app.queuePrompt(0)).resolves.toBe(true)

      expect(showDialog).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'global-error' }),
      )
      expect(
        useExecutionErrorStore().nodeErrorsFor(rootGraphIdOf(app)),
      ).toBeNull()
    })

    it('preserves a successful result when prompt errors omit node errors', async () => {
      prepareEmptyPromptQueue()
      vi.spyOn(api, 'queuePrompt').mockRejectedValue(
        new PromptExecutionError({
          error: {
            type: 'prompt_no_outputs',
            message: 'Prompt has no outputs',
            details: '',
          },
        }),
      )

      await expect(app.queuePrompt(0)).resolves.toBe(true)
    })

    it('uses the last processed queue item result after an earlier failure', async () => {
      prepareEmptyPromptQueue()
      let rejectFirst!: (reason?: unknown) => void
      const firstResponse = new Promise<never>((_, reject) => {
        rejectFirst = reject
      })
      vi.spyOn(api, 'queuePrompt')
        .mockImplementationOnce(() => firstResponse)
        .mockResolvedValueOnce({
          prompt_id: 'job-2',
        })

      const firstQueue = app.queuePrompt(0)
      await vi.waitFor(() => {
        expect(api.queuePrompt).toHaveBeenCalledTimes(1)
      })
      await expect(app.queuePrompt(0)).resolves.toBe(false)

      rejectFirst(
        new PromptExecutionError({
          node_errors: {},
          error: {
            type: 'prompt_no_outputs',
            message: 'Prompt has no outputs',
            details: '',
          },
        }),
      )

      await expect(firstQueue).resolves.toBe(true)
      expect(
        useExecutionErrorStore().nodeErrorsFor(rootGraphIdOf(app)),
      ).toBeNull()
    })

    describe('a hard-cap budget refusal', () => {
      const ownerCapRefusal = {
        error_type: 'budget_exceeded',
        denied_reason: 'workspace_cap_exceeded',
        error: {
          type: 'PAYMENT_REQUIRED',
          message: 'A workspace budget has been reached.',
          details: '',
          reason: 'budget_exceeded',
        },
        budget: {
          scope_kind: 'workspace',
          resets_at: '2026-12-15T12:00:00Z',
          set_by: 'u1',
          spent_credits: 50000,
          limit_credits: 50000,
        },
        node_errors: {},
      }

      function refuseRun(
        response: Record<string, unknown>,
        {
          onCloud,
          hardCapsEnabled,
          newUxEnabled = true,
        }: {
          onCloud: boolean
          hardCapsEnabled: boolean
          newUxEnabled?: boolean
        },
        status = 402,
      ) {
        vi.spyOn(distribution, 'isCloud', 'get').mockReturnValue(onCloud)
        vi.mocked(useBillingCapabilities).mockClear()
        useRemoteConfigStore().acceptConfig(
          {
            billing_new_ux_enabled: newUxEnabled,
            workspace_budgets_hard_caps_enabled: hardCapsEnabled,
          },
          false,
        )
        prepareEmptyPromptQueue()
        vi.spyOn(api, 'queuePrompt').mockRejectedValue(
          new PromptExecutionError(response, status),
        )
      }

      const budgetRefusalDialogOpen = () =>
        useDialogStore().isDialogOpen('budget-refusal')

      function recordBillingEvents() {
        const trackBillingEvent = vi.fn()
        const registry = new TelemetryRegistry()
        registry.registerProvider({ trackBillingEvent })
        setTelemetryRegistry(registry)
        onTestFinished(() => setTelemetryRegistry(null))
        return trackBillingEvent
      }

      const memberCapRefusal = { ...ownerCapRefusal, budget: undefined }

      it('opens the Owner budget dialog on Cloud with the hard-caps flag on', async () => {
        refuseRun(ownerCapRefusal, { onCloud: true, hardCapsEnabled: true })

        await app.queuePrompt(0)

        expect(budgetRefusalDialogOpen()).toBe(true)
        expect(
          useExecutionErrorStore().promptErrorFor(rootGraphIdOf(app)),
        ).toBeNull()
      })

      const unchangedRunError = {
        type: 'PAYMENT_REQUIRED',
        message: 'A workspace budget has been reached.',
        details: '',
      }

      it.for([
        [
          'with the hard-caps flag off',
          { onCloud: true, hardCapsEnabled: false },
          { ...unchangedRunError, reason: 'budget_exceeded' },
        ],
        [
          'off Cloud',
          { onCloud: false, hardCapsEnabled: true },
          unchangedRunError,
        ],
      ] as const)(
        'keeps an Owner refusal in the unchanged run error %s',
        async ([, gate, runError]) => {
          refuseRun(ownerCapRefusal, gate)

          await app.queuePrompt(0)

          expect(budgetRefusalDialogOpen()).toBe(false)
          expect(useBillingCapabilities).not.toHaveBeenCalled()
          expect(
            useExecutionErrorStore().promptErrorFor(rootGraphIdOf(app)),
          ).toStrictEqual(runError)
        },
      )

      const budgetCheckOutage = {
        error_type: 'budget_check_unavailable',
        denied_reason: 'budget_check_unavailable',
        error: {
          type: 'SERVICE_UNAVAILABLE',
          message: 'Budget check unavailable',
          details: '',
        },
        node_errors: {},
      }

      it('rejects a Chat run when Cloud could not check the budget', async () => {
        refuseRun(
          budgetCheckOutage,
          { onCloud: true, hardCapsEnabled: true },
          503,
        )
        const clientId = api.clientId
        api.clientId = 'chat-client'
        onTestFinished(() => {
          api.clientId = clientId
        })
        const settle = vi.fn()
        await app.queuePrompt(0, 1, {
          submission: {
            promptId: 'chat-job',
            prepare: (output) => output,
            settle,
          },
        })
        expect(settle).toHaveBeenCalledExactlyOnceWith('rejected')
      })

      it('opens the budget check outage dialog on Cloud with the hard-caps flag on', async () => {
        refuseRun(
          budgetCheckOutage,
          { onCloud: true, hardCapsEnabled: true },
          503,
        )

        await app.queuePrompt(0)

        expect(budgetRefusalDialogOpen()).toBe(true)
        expect(
          useExecutionErrorStore().promptErrorFor(rootGraphIdOf(app)),
        ).toBeNull()
      })

      it('leaves the Owner refusal view to the dialog and reports no member view', async () => {
        refuseRun(ownerCapRefusal, { onCloud: true, hardCapsEnabled: true })
        const trackBillingEvent = recordBillingEvents()

        await app.queuePrompt(0)

        expect(budgetRefusalDialogOpen()).toBe(true)
        expect(trackBillingEvent).not.toHaveBeenCalled()
      })

      it('reports the member refusal viewed when Cloud serves no budget amounts', async () => {
        refuseRun(memberCapRefusal, { onCloud: true, hardCapsEnabled: true })
        const trackBillingEvent = recordBillingEvents()

        await app.queuePrompt(0)

        expect(budgetRefusalDialogOpen()).toBe(false)
        expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
          operation: 'budget_refusal',
          stage: 'viewed',
          outcome: 'pending',
          reason: 'workspace_cap_exceeded',
          view: 'member',
          has_reset_date: false,
        })
      })

      it('reports a budget check outage viewed on Cloud with the hard-caps flag on', async () => {
        refuseRun(
          budgetCheckOutage,
          { onCloud: true, hardCapsEnabled: true },
          503,
        )
        const trackBillingEvent = recordBillingEvents()

        await app.queuePrompt(0)

        expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
          operation: 'budget_check_unavailable',
          stage: 'viewed',
          outcome: 'pending',
        })
      })

      it.for(
        (
          [
            [
              'with the hard-caps flag off',
              { onCloud: true, hardCapsEnabled: false },
            ],
            ['off Cloud', { onCloud: false, hardCapsEnabled: true }],
          ] as const
        ).flatMap(([gateName, gate]) =>
          (
            [
              ['an Owner refusal', ownerCapRefusal, 402],
              ['a member refusal', memberCapRefusal, 402],
              ['a budget check outage', budgetCheckOutage, 503],
            ] as const
          ).map(
            ([refusalName, response, status]) =>
              [`${refusalName} ${gateName}`, gate, response, status] as const,
          ),
        ),
      )(
        'reports no billing event for %s',
        async ([, gate, response, status]) => {
          refuseRun(response, gate, status)
          const trackBillingEvent = recordBillingEvents()

          await app.queuePrompt(0)

          expect(trackBillingEvent).not.toHaveBeenCalled()
        },
      )

      const budgetCheckOutageReport = {
        surface: 'billing',
        errorType: 'error_checking_workspace_budget',
      }

      it('reports the budget check outage once on Cloud with the hard-caps flag on', async () => {
        refuseRun(
          budgetCheckOutage,
          { onCloud: true, hardCapsEnabled: true },
          503,
        )

        await app.queuePrompt(0)

        expect(reportError).toHaveBeenCalledExactlyOnceWith(
          expect.any(PromptExecutionError),
          budgetCheckOutageReport,
        )
      })

      const queueNodeIds = [createNodeExecutionId([7])]

      function clickTryAgain() {
        const onTryAgain = useDialogStore().dialogStack.find(
          (dialog) => dialog.key === 'budget-refusal',
        )?.contentProps.onTryAgain
        if (typeof onTryAgain !== 'function')
          throw new Error('The outage dialog offers no Try again')
        onTryAgain()
      }

      it('retries only the runs the outage refused, with the original intent, on Try again', async () => {
        refuseRun(
          budgetCheckOutage,
          { onCloud: true, hardCapsEnabled: true },
          503,
        )
        vi.mocked(api.queuePrompt).mockResolvedValueOnce({
          prompt_id: 'accepted-run',
          node_errors: {},
        })
        const intent = { trigger_source: 'keybinding' } as const
        await app.queuePrompt(0, 3, { queueNodeIds, intent })
        const retry = vi.spyOn(app, 'queuePrompt').mockResolvedValue(true)
        const trackBillingEvent = recordBillingEvents()

        clickTryAgain()

        expect(retry).toHaveBeenCalledExactlyOnceWith(0, 2, {
          queueNodeIds,
          intent,
        })
        expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ stage: 'retried', result: 'resubmitted' }),
        )
      })

      it('does not retry on Try again after the signed-in identity changed', async () => {
        refuseRun(
          budgetCheckOutage,
          { onCloud: true, hardCapsEnabled: true },
          503,
        )
        await app.queuePrompt(0, 3, { queueNodeIds })
        Object.assign(useTeamWorkspaceStore(), {
          workspaceTransitionGeneration: 1,
        })
        const retry = vi.spyOn(app, 'queuePrompt').mockResolvedValue(true)

        clickTryAgain()

        expect(retry).not.toHaveBeenCalled()
      })

      it('shows a failed retry once without reporting it again', async () => {
        refuseRun(
          budgetCheckOutage,
          { onCloud: true, hardCapsEnabled: true },
          503,
        )
        await app.queuePrompt(0)
        vi.mocked(reportError).mockClear()
        vi.spyOn(app, 'queuePrompt').mockRejectedValue(
          new Error('Prompt build failed'),
        )

        clickTryAgain()

        await vi.waitFor(() =>
          expect(useToast().error).toHaveBeenCalledExactlyOnceWith(
            expect.any(String),
            { description: 'Prompt build failed' },
          ),
        )
        expect(reportError).not.toHaveBeenCalled()
      })

      it('does not run another workflow on Try again after switching away while the refused request was pending', async () => {
        refuseRun(
          budgetCheckOutage,
          { onCloud: true, hardCapsEnabled: true },
          503,
        )
        let refuseWorkflowA!: (reason: unknown) => void
        vi.mocked(api.queuePrompt).mockImplementationOnce(
          () =>
            new Promise((_, reject) => {
              refuseWorkflowA = reject
            }),
        )
        const runWorkflowA = app.queuePrompt(0, 3, { queueNodeIds })
        await vi.waitFor(() => expect(api.queuePrompt).toHaveBeenCalledOnce())
        useWorkflowStore().activeWorkflow = markLoaded(
          new ComfyWorkflow({
            path: 'workflows/b.json',
            modified: 0,
            size: 0,
          }),
        )
        refuseWorkflowA(new PromptExecutionError(budgetCheckOutage, 503))
        await runWorkflowA
        const retry = vi.spyOn(app, 'queuePrompt').mockResolvedValue(true)
        const trackBillingEvent = recordBillingEvents()

        clickTryAgain()

        expect(retry).not.toHaveBeenCalled()
        expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            stage: 'retried',
            result: 'workflow_changed',
          }),
        )
      })

      it.for([
        [
          'with the hard-caps flag off',
          { onCloud: true, hardCapsEnabled: false },
        ],
        ['off Cloud', { onCloud: false, hardCapsEnabled: true }],
        [
          'with the new billing UX off',
          { onCloud: true, hardCapsEnabled: true, newUxEnabled: false },
        ],
      ] as const)(
        'keeps a budget check outage in the run error %s',
        async ([, gate]) => {
          refuseRun(budgetCheckOutage, gate, 503)

          await app.queuePrompt(0)

          expect(budgetRefusalDialogOpen()).toBe(false)
          expect(
            useExecutionErrorStore().promptErrorFor(rootGraphIdOf(app)),
          ).toMatchObject({
            type: 'SERVICE_UNAVAILABLE',
          })
          expect(reportError).not.toHaveBeenCalledWith(
            expect.anything(),
            budgetCheckOutageReport,
          )
        },
      )
    })
  })

  describe('workflow lifecycle', () => {
    it.for([
      { indices: ['1', '3'], nested: false },
      { indices: ['99', '1', '3', '5', '7', '9'], nested: false },
      { indices: ['1', '3'], nested: true },
    ])(
      'restores submitted DynamicGroup rows in encounter order: %j',
      async ({ indices, nested }) => {
        const graph = new LGraph()
        Reflect.set(app, 'rootGraphInternal', graph)
        const nodeType = 'test/ApiDynamicGroup'
        const group = {
          min: 0,
          max: 5,
          template: {
            required: {
              strength: ['FLOAT', { default: 1 }],
              '10': ['STRING', { default: '' }],
            },
          },
        } as const
        const input: NonNullable<ComfyNodeDef['input']> = {
          required: { loras: ['COMFY_DYNAMICGROUP_V3', group] },
        }
        const definitionInput: NonNullable<ComfyNodeDef['input']> = nested
          ? {
              required: {
                mode: [
                  'COMFY_DYNAMICCOMBO_V3',
                  {
                    options: [
                      { key: 'off', inputs: {} },
                      { key: 'on', inputs: input },
                    ],
                  },
                ],
              },
            }
          : input
        const prefix = nested ? 'mode.loras' : 'loras'
        class ApiDynamicGroup extends LGraphNode {
          constructor() {
            super('API DynamicGroup')
            this.comfyClass = nodeType
            this.serialize_widgets = true
            for (const [name, spec] of Object.entries(
              definitionInput.required ?? {},
            )) {
              useLitegraphService().addNodeInput(
                this,
                transformInputSpecV1ToV2(spec, { name, isOptional: false }),
              )
            }
          }
        }
        LiteGraph.registerNodeType(nodeType, ApiDynamicGroup)
        const sourceType = 'test/ApiDynamicGroupSource'
        class ApiDynamicGroupSource extends LGraphNode {
          constructor() {
            super('Source')
            this.addOutput('strength', 'FLOAT')
          }
        }
        LiteGraph.registerNodeType(sourceType, ApiDynamicGroupSource)
        useNodeDefStore().updateNodeDefs([
          {
            name: nodeType,
            display_name: nodeType,
            category: 'test',
            python_module: 'test',
            description: '',
            output: [],
            output_node: false,
            deprecated: false,
            experimental: false,
            input: definitionInput,
          },
        ])
        const inputs = Object.fromEntries(
          indices.map((index, position) => [
            `${prefix}.${index}.strength`,
            position + 0.5,
          ]),
        )
        try {
          await app.loadApiJson(
            {
              '1': {
                class_type: nodeType,
                inputs: {
                  ...inputs,
                  [`${prefix}.${indices.at(-1)}.strength`]: ['2', 0],
                  [`${prefix}.10`]: 'malformed',
                  [prefix]: 0,
                  [`${prefix}.$add`]: 0,
                  [`${prefix}.$notice`]: 'not an input',
                  [`${prefix}.0`]: 0,
                  ...(nested ? { mode: 'on' } : {}),
                },
                _meta: { title: nodeType },
              },
              '2': {
                class_type: sourceType,
                inputs: {},
                _meta: { title: sourceType },
              },
            },
            '',
          )
          const node = graph.getNodeById(toNodeId(1))
          expect(
            node?.widgets?.filter((w) => w.type === 'dynamic_group_row'),
          ).toHaveLength(indices.length)
          expect(
            node?.widgets
              ?.filter((w) => w.name.endsWith('.strength'))
              .map((w) => [w.name, w.value]),
          ).toEqual(
            indices.map((_, position) => [
              `${prefix}.${position}.strength`,
              position === indices.length - 1 ? 1 : position + 0.5,
            ]),
          )
          expect(
            node?.widgets
              ?.filter((w) => w.name.endsWith('.10'))
              .map((w) => w.value),
          ).toEqual(indices.map(() => ''))
          const slot = node?.findInputSlot(
            `${prefix}.${indices.length - 1}.strength`,
          )
          const link = slot === undefined ? undefined : node?.getInputLink(slot)
          expect(link?.origin_id).toBe(toNodeId(2))
          expect(link?.origin_slot).toBe(0)
        } finally {
          LiteGraph.unregisterNodeType(nodeType)
          LiteGraph.unregisterNodeType(sourceType)
        }
      },
    )

    it('clears missing node packs before loading API JSON without missing nodes', async () => {
      const graph = new LGraph()
      const activeSubgraph = createTestSubgraph({ rootGraph: graph })
      Reflect.set(app, 'rootGraphInternal', graph)
      Reflect.set(mockCanvas, 'graph', activeSubgraph)
      Reflect.set(mockCanvas, 'subgraph', activeSubgraph)
      vi.mocked(mockCanvas.setGraph).mockImplementation((nextGraph) => {
        Reflect.set(mockCanvas, 'graph', nextGraph)
        Reflect.set(mockCanvas, 'subgraph', null)
      })
      const missingNodesStore = useMissingNodesErrorStore()
      const outgoingRootGraphId = rootGraphIdOf(app)
      missingNodesStore.setMissingNodeTypes(outgoingRootGraphId, [
        'MissingGroupNode',
      ])
      const nodeType = 'test/RegisteredApiNode'
      class RegisteredApiNode extends LGraphNode {}
      LiteGraph.registerNodeType(nodeType, RegisteredApiNode)

      await app.loadApiJson(
        {
          '1': {
            class_type: nodeType,
            inputs: {},
            _meta: { title: 'Registered API Node' },
          },
        },
        '',
      )

      expect(
        missingNodesStore.missingNodesErrorFor(outgoingRootGraphId),
      ).toBeNull()
      expect(
        missingNodesStore.missingNodesErrorFor(rootGraphIdOf(app)),
      ).toBeNull()
      expect(mockCanvas.setGraph).toHaveBeenCalledWith(graph)
      expect(mockCanvas.graph).toBe(graph)
      expect(mockCanvas.subgraph).toBeNull()
    })

    it.for([
      { cnr_id: 'some-pack', ver: '9.9.9' },
      { aux_id: 'someuser/some-repo', ver: 'abcdef12' },
      { cnr_id: 'some-pack', aux_id: 'someuser/some-repo', ver: '9.9.9' },
    ])(
      'preserves pack identity through API import and workflow reload: %j',
      async (properties) => {
        const sourceGraph = new LGraph()
        const source = new LGraphNode('Uninstalled')
        source.comfyClass = 'UninstalledPackNode'
        Object.assign(source.properties, properties)
        sourceGraph.add(source)
        const { output } = await graphToPrompt(sourceGraph)
        expect(output[String(source.id)]._meta).toEqual({
          title: 'Uninstalled',
          ...properties,
        })

        const graph = new LGraph()
        Reflect.set(app, 'rootGraphInternal', graph)
        const nodeReplacementStore = useNodeReplacementStore()
        vi.spyOn(nodeReplacementStore, 'load').mockResolvedValue()

        const cleanup = installErrorClearingHooks(graph)
        try {
          await app.loadApiJson(output, '')
          expect(
            useMissingNodesErrorStore().missingNodesErrorFor(rootGraphIdOf(app))
              ?.nodeTypes,
          ).toEqual([
            expect.objectContaining({
              type: 'UninstalledPackNode',
              cnrId: properties.cnr_id ?? properties.aux_id,
            }),
          ])

          const saved = graph.serialize()
          expect(saved.nodes[0].properties).toEqual(properties)
          expect(zComfyWorkflow.safeParse(saved).success).toBe(true)
          const reloaded = new LGraph()
          reloaded.configure({ ...saved, id: reloaded.id })
          expect(reloaded.nodes[0].properties).toEqual(properties)
          expect(reloaded.serialize().nodes[0].properties).toEqual(properties)
        } finally {
          cleanup()
        }
      },
    )

    it.for([
      {
        name: 'non-string fields',
        metadata: { cnr_id: {}, aux_id: {}, ver: [] },
        expectedProperties: {},
        expectedCnrId: undefined,
      },
      {
        name: 'empty fields',
        metadata: { cnr_id: '', aux_id: '', ver: '' },
        expectedProperties: {},
        expectedCnrId: undefined,
      },
      {
        name: 'invalid formats',
        metadata: {
          cnr_id: 'owner/repo',
          aux_id: 'missing-slash',
          ver: 'not a version',
        },
        expectedProperties: {},
        expectedCnrId: undefined,
      },
      {
        name: 'invalid cnr_id with valid siblings',
        metadata: { cnr_id: {}, aux_id: 'owner/repo', ver: '1.0.0' },
        expectedProperties: { aux_id: 'owner/repo', ver: '1.0.0' },
        expectedCnrId: 'owner/repo',
      },
      {
        name: 'invalid aux_id with valid siblings',
        metadata: { cnr_id: 'some-pack', aux_id: {}, ver: '1.0.0' },
        expectedProperties: { cnr_id: 'some-pack', ver: '1.0.0' },
        expectedCnrId: 'some-pack',
      },
      {
        name: 'invalid ver with valid siblings',
        metadata: { cnr_id: 'some-pack', aux_id: 'owner/repo', ver: [] },
        expectedProperties: { cnr_id: 'some-pack', aux_id: 'owner/repo' },
        expectedCnrId: 'some-pack',
      },
      {
        name: 'empty cnr_id with valid aux_id fallback',
        metadata: { cnr_id: '', aux_id: 'owner/repo', ver: '1.0.0' },
        expectedProperties: { aux_id: 'owner/repo', ver: '1.0.0' },
        expectedCnrId: 'owner/repo',
      },
    ])(
      'validates API placeholder pack metadata: $name',
      async ({ metadata, expectedProperties, expectedCnrId }) => {
        const graph = new LGraph()
        Reflect.set(app, 'rootGraphInternal', graph)
        const cleanupErrorHooks = installErrorClearingHooks(graph)
        const missingNodesStore = useMissingNodesErrorStore()
        const nodeReplacementStore = useNodeReplacementStore()
        vi.spyOn(nodeReplacementStore, 'load').mockResolvedValue()
        const apiData: unknown = {
          '1': {
            class_type: 'UninstalledPackNode',
            inputs: {},
            _meta: {
              title: 'Uninstalled',
              ...metadata,
            },
          },
        }
        assert(app.isApiJson(apiData), 'Expected valid API JSON')

        try {
          await app.loadApiJson(apiData, '')

          const [placeholder] = graph.nodes
          expect(placeholder.properties).toEqual(expectedProperties)
          expect(
            missingNodesStore.missingNodesErrorFor(rootGraphIdOf(app))
              ?.nodeTypes,
          ).toEqual([
            expect.objectContaining({
              type: 'UninstalledPackNode',
              cnrId: expectedCnrId,
            }),
          ])
        } finally {
          cleanupErrorHooks()
        }
      },
    )

    it.for([
      { name: 'without pack metadata', metadata: { title: 'Original text' } },
      {
        name: 'with pack metadata',
        metadata: { title: 'Original text', cnr_id: 'old-pack', ver: '1.0.0' },
      },
    ])(
      'preserves replacement defaults for API text substitutions $name',
      async ({ metadata }) => {
        const graph = new LGraph()
        Reflect.set(app, 'rootGraphInternal', graph)
        showGraphOnCanvas(graph)
        const nodeType = 'test/ReplacementText'
        class ReplacementText extends LGraphNode {
          constructor() {
            super('Replacement text')
            this.addProperty('Node name for S&R', nodeType, 'string')
            this.addWidget('text', 'text', 'Default text', () => {})
          }
        }
        LiteGraph.registerNodeType(nodeType, ReplacementText)
        const cleanupErrorHooks = installErrorClearingHooks(graph)
        onTestFinished(() => {
          cleanupErrorHooks()
        })
        useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] = true
        const replacementStore = useNodeReplacementStore()
        replacementStore.isLoaded = true
        replacementStore.replacements = {
          OldTextNode: [
            {
              old_node_id: 'OldTextNode',
              new_node_id: nodeType,
              old_widget_ids: ['text'],
              input_mapping: [{ old_id: 'text', new_id: 'text' }],
              output_mapping: null,
            },
          ],
        }

        await app.loadApiJson(
          {
            '1': {
              class_type: 'OldTextNode',
              inputs: { text: 'Imported prompt text' },
              _meta: metadata,
            },
          },
          '',
        )
        const missingTypes =
          useMissingNodesErrorStore().missingNodesErrorFor(rootGraphIdOf(app))
            ?.nodeTypes ?? []
        expect(useNodeReplacement().replaceNodesInPlace(missingTypes)).toEqual([
          'OldTextNode',
        ])
        expect(
          applyTextReplacements(graph, '%test/ReplacementText.text%'),
        ).toBe('Imported prompt text')
      },
    )

    it('restores late autogrow widgets and links without repeating callbacks', async () => {
      const graph = new LGraph()
      const previousAppGraph = Reflect.get(app, 'rootGraphInternal')
      Reflect.set(app, 'rootGraphInternal', graph)
      const sourceType = 'test/ApiSourceNode'
      const targetType = 'test/ApiTargetNode'
      const targetConnectionChanges = vi.fn()
      class ApiSourceNode extends LGraphNode {
        constructor(title = 'ApiSourceNode') {
          super(title)
          this.addOutput('out', 'LATENT')
        }
      }
      class ApiTargetNode extends LGraphNode {
        constructor(title = 'ApiTargetNode') {
          super(title)
          this.widgets = []
          addAutogrow(this, {
            min: 0,
            input: {
              required: {
                image: ['LATENT', {}],
                weight: ['FLOAT', { default: 1 }],
              },
            },
          })
        }
        override onConnectionsChange(...args: unknown[]) {
          targetConnectionChanges(...args)
        }
      }
      LiteGraph.registerNodeType(sourceType, ApiSourceNode)
      LiteGraph.registerNodeType(targetType, ApiTargetNode)

      try {
        await app.loadApiJson(
          {
            '2': {
              class_type: targetType,
              inputs: {
                '0.weight2': 0.5,
                '0.image2': ['1', 0],
                '0.image1': ['1', 0],
                '0.image0': ['1', 0],
              },
              _meta: { title: 'Api Target' },
            },
            '1': {
              class_type: sourceType,
              inputs: {},
              _meta: { title: 'Api Source' },
            },
          },
          '',
        )

        expect(targetConnectionChanges).toHaveBeenCalledTimes(3)
        expect(graph.links.size).toBe(3)
        expect(
          graph
            .getNodeById(toNodeId(2))
            ?.widgets?.find((widget) => widget.name === '0.weight2')?.value,
        ).toBe(0.5)
      } finally {
        Reflect.set(app, 'rootGraphInternal', previousAppGraph)
        LiteGraph.unregisterNodeType(sourceType)
        LiteGraph.unregisterNodeType(targetType)
      }
    })

    it('saves links connected on retry in missing-node snapshots', async () => {
      const graph = new LGraph()
      const previousAppGraph = Reflect.get(app, 'rootGraphInternal')
      Reflect.set(app, 'rootGraphInternal', graph)
      vi.spyOn(useNodeReplacementStore(), 'load').mockResolvedValue()
      const sourceType = 'test/ApiSnapshotSource'
      const lateType = 'test/ApiLateOutput'
      class SnapshotSource extends LGraphNode {
        constructor() {
          super('Snapshot source')
          this.addOutput('out', 'LATENT')
        }
      }
      class LateOutput extends LGraphNode {
        constructor() {
          super('Late output')
          this.addInput('input', 'LATENT')
        }
        override onConnectionsChange(...args: unknown[]) {
          if (args[2] && !this.outputs.length) this.addOutput('out', 'LATENT')
        }
      }
      LiteGraph.registerNodeType(sourceType, SnapshotSource)
      LiteGraph.registerNodeType(lateType, LateOutput)
      try {
        await app.loadApiJson(
          {
            '1': {
              class_type: 'MissingRetryTarget',
              inputs: { input: ['2', 0] },
              _meta: { title: 'Missing' },
            },
            '2': {
              class_type: lateType,
              inputs: { input: ['3', 0] },
              _meta: { title: 'Late output' },
            },
            '3': {
              class_type: sourceType,
              inputs: {},
              _meta: { title: 'Source' },
            },
          },
          '',
        )
        const placeholder = graph.getNodeById(toNodeId(1))
        const link = placeholder?.getInputLink(0)?.id
        expect(link).toBeDefined()
        expect(link).not.toBeNull()
        expect(placeholder?.last_serialization?.inputs?.[0].link).toBe(link)
        const saved = graph.serialize()
        const reloaded = new LGraph()
        reloaded.configure({ ...saved, id: reloaded.id })
        expect(reloaded.getNodeById(toNodeId(1))?.getInputLink(0)?.id).toBe(
          link,
        )
        expect(reloaded.links.size).toBe(2)
      } finally {
        Reflect.set(app, 'rootGraphInternal', previousAppGraph)
        LiteGraph.unregisterNodeType(sourceType)
        LiteGraph.unregisterNodeType(lateType)
      }
    })

    it('does not retry a connection vetoed by an extension callback', async () => {
      const graph = new LGraph()
      const previousAppGraph = Reflect.get(app, 'rootGraphInternal')
      Reflect.set(app, 'rootGraphInternal', graph)
      const sourceType = 'test/ApiVetoSourceNode'
      const targetType = 'test/ApiVetoTargetNode'
      const connectionAttempts = vi.fn()
      class ApiVetoSourceNode extends LGraphNode {
        constructor(title = 'ApiVetoSourceNode') {
          super(title)
          this.addOutput('out', 'LATENT')
        }
      }
      class ApiVetoTargetNode extends LGraphNode {
        constructor(title = 'ApiVetoTargetNode') {
          super(title)
          this.addInput('input', 'LATENT')
        }
        override onConnectInput() {
          connectionAttempts()
          return false
        }
      }
      LiteGraph.registerNodeType(sourceType, ApiVetoSourceNode)
      LiteGraph.registerNodeType(targetType, ApiVetoTargetNode)

      try {
        await app.loadApiJson(
          {
            '2': {
              class_type: targetType,
              inputs: { input: ['1', 0] },
              _meta: { title: 'API Veto Target' },
            },
            '1': {
              class_type: sourceType,
              inputs: {},
              _meta: { title: 'API Veto Source' },
            },
          },
          '',
        )

        expect(connectionAttempts).toHaveBeenCalledOnce()
        expect(graph.links.size).toBe(0)
      } finally {
        Reflect.set(app, 'rootGraphInternal', previousAppGraph)
        LiteGraph.unregisterNodeType(sourceType)
        LiteGraph.unregisterNodeType(targetType)
      }
    })

    it('remaps flattened subgraph ids to colon-free local ids', async () => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const cleanupErrorHooks = installErrorClearingHooks(graph)
      const missingNodesStore = useMissingNodesErrorStore()
      const nodeReplacementStore = useNodeReplacementStore()
      vi.spyOn(nodeReplacementStore, 'load').mockResolvedValue()
      const sourceType = 'test/FlattenedSourceNode'
      const targetType = 'test/FlattenedTargetNode'
      class FlattenedSourceNode extends LGraphNode {
        constructor(title = 'FlattenedSourceNode') {
          super(title)
          this.addOutput('out', 'LATENT')
        }
      }
      class FlattenedTargetNode extends LGraphNode {
        constructor(title = 'FlattenedTargetNode') {
          super(title)
          this.addInput('samples', 'LATENT')
        }
      }
      LiteGraph.registerNodeType(sourceType, FlattenedSourceNode)
      LiteGraph.registerNodeType(targetType, FlattenedTargetNode)

      try {
        await app.loadApiJson(
          {
            '194:45': {
              class_type: sourceType,
              inputs: {},
              _meta: { title: 'Inner source' },
            },
            '7': {
              class_type: targetType,
              inputs: { samples: ['194:45', 0] },
              _meta: { title: 'Root target' },
            },
            '194:46': {
              class_type: 'UninstalledInnerNode',
              inputs: {},
              _meta: { title: 'Missing inner' },
            },
            '194_45': {
              class_type: targetType,
              inputs: { samples: ['194:45', 0] },
              _meta: { title: 'Occupies the remap target' },
            },
          },
          '',
        )

        expect(graph.nodes.every((n) => !String(n.id).includes(':'))).toBe(true)
        // "194_45" was already taken by a literal id, so the remap suffixes.
        expect(graph.getNodeById(toNodeId('194_45'))?.type).toBe(targetType)
        expect(graph.getNodeById(toNodeId('194_45_'))?.type).toBe(sourceType)
        expect(graph.links.size).toBe(2)
        expect(
          missingNodesStore.missingNodesErrorFor(rootGraphIdOf(app))?.nodeTypes,
        ).toEqual([
          expect.objectContaining({
            type: 'UninstalledInnerNode',
            nodeId: '194_46',
          }),
        ])
      } finally {
        cleanupErrorHooks()
      }
    })

    it('unwraps exported widget values on API JSON import', async () => {
      const graph = new LGraph()
      const previousAppGraph = app.rootGraph
      Reflect.set(app, 'rootGraphInternal', graph)
      const widgetNodeType = 'test/ApiCurveNode'
      const curveCallback = vi.fn()
      class ApiCurveNode extends LGraphNode {
        constructor(title = 'ApiCurveNode') {
          super(title)
          this.addWidget(
            'curve',
            'curve',
            { points: [], interpolation: 'linear' },
            curveCallback,
          )
          this.addWidget('text', 'points', '', null)
        }
      }
      LiteGraph.registerNodeType(widgetNodeType, ApiCurveNode)
      const curve: CurveData = {
        points: [
          [0, 0],
          [0.5, 1],
        ],
        interpolation: 'linear',
      }
      const points = [
        [0, 0],
        [0.5, 1],
      ]

      try {
        await app.loadApiJson(
          {
            '1': {
              class_type: widgetNodeType,
              inputs: {
                curve: { __type__: 'CURVE', __value__: curve },
                points: { __value__: points },
              },
              _meta: { title: 'Curve' },
            },
            '2': {
              class_type: 'Uninstalled/CurveNode',
              inputs: {
                curve: { __type__: 'CURVE', __value__: curve },
                points: { __value__: points },
              },
              _meta: { title: 'Missing Curve' },
            },
          },
          '',
        )

        const widgetNode = graph.nodes.find((n) => n.type === widgetNodeType)
        expect(widgetNode?.widgets?.[0].value).toEqual(curve)
        expect(widgetNode?.widgets?.[1].value).toEqual(points)
        expect(curveCallback).toHaveBeenCalledWith(curve)

        const placeholder = graph.nodes.find(
          (n) => n.type === 'Uninstalled/CurveNode',
        )
        expect(placeholder?.last_serialization?.widgets_values).toEqual([
          curve,
          points,
        ])
        expect(
          placeholder?.last_serialization?.widgets_values_named,
        ).toMatchObject({ curve, points })

        const passthrough = { __value__: 'not-the-wrapper', other: 1 }
        await app.loadApiJson(
          {
            '1': {
              class_type: widgetNodeType,
              inputs: { points: passthrough },
              _meta: { title: 'Curve' },
            },
          },
          '',
        )
        const passthroughNode = graph.nodes
          .filter((n) => n.type === widgetNodeType)
          .at(-1)
        expect(passthroughNode?.widgets?.[1].value).toEqual(passthrough)
      } finally {
        Reflect.set(app, 'rootGraphInternal', previousAppGraph)
      }
    })

    it('keeps importing when a widget callback rejects an API value', async () => {
      const graph = new LGraph()
      const previousAppGraph = app.rootGraph
      Reflect.set(app, 'rootGraphInternal', graph)
      const videoCallback = (value: string) => value.lastIndexOf('.')
      class VhsLoadVideoNode extends LGraphNode {
        constructor() {
          super('Load Video')
          this.addWidget('text', 'video', 'default.mp4', videoCallback)
        }
      }
      LiteGraph.registerNodeType('VHS_LoadVideo', VhsLoadVideoNode)

      try {
        await expect(
          app.loadApiJson(
            {
              '1': {
                class_type: 'VHS_LoadVideo',
                inputs: { video: 1 },
                _meta: { title: 'Load Video' },
              },
              '2': {
                class_type: 'VHS_LoadVideo',
                inputs: { video: 'input/later.mp4' },
                _meta: { title: 'Later Video' },
              },
            },
            'invalid-vhs-api-prompt.json',
          ),
        ).resolves.toBeUndefined()

        const videoWidget = graph.nodes[0]?.widgets?.find(
          ({ name }) => name === 'video',
        )
        expect(videoWidget?.value).toBe(1)
        expect(
          graph.nodes[1]?.widgets?.find(({ name }) => name === 'video')?.value,
        ).toBe('input/later.mp4')
        expect(mockWorkflowService.afterLoadNewGraph).toHaveBeenCalled()
        expect(reportError).toHaveBeenCalledWith(expect.any(TypeError), {
          surface: 'graph',
          errorType: 'failure_invoking_api_workflow_widget_callback',
          tags: {
            node_type: 'VHS_LoadVideo',
            widget_name: 'video',
          },
          context: { fileName: 'invalid-vhs-api-prompt.json' },
        })
      } finally {
        LiteGraph.unregisterNodeType('VHS_LoadVideo')
        Reflect.set(app, 'rootGraphInternal', previousAppGraph)
      }
    })

    it('creates a removable placeholder for an API JSON missing node', async () => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const cleanupErrorHooks = installErrorClearingHooks(graph)
      const missingNodesStore = useMissingNodesErrorStore()
      const missingNodeType = 'Uninstalled<&Node>'
      const replacement: NodeReplacement = {
        new_node_id: 'ReplacementNode',
        old_node_id: missingNodeType,
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      }
      const nodeReplacementStore = useNodeReplacementStore()
      const loadReplacements = vi
        .spyOn(nodeReplacementStore, 'load')
        .mockResolvedValue()
      const getReplacement = vi
        .spyOn(nodeReplacementStore, 'getReplacementFor')
        .mockReturnValue(replacement)
      const apiData: unknown = {
        '-1': {
          class_type: missingNodeType,
          inputs: {},
        },
      }
      assert(app.isApiJson(apiData), 'Expected valid API JSON')

      try {
        await app.loadApiJson(apiData, 'api-missing')

        const placeholder = graph.nodes.at(0)
        assert.exists(placeholder, 'Expected missing-node placeholder')
        expect(placeholder).toMatchObject({
          type: 'UninstalledNode',
          title: missingNodeType,
          has_errors: true,
        })
        expect(placeholder.id).not.toBe(toNodeId(-1))
        expect(placeholder.serialize()).toMatchObject({
          id: placeholder.id,
          type: missingNodeType,
          title: missingNodeType,
        })
        expect(
          missingNodesStore.missingNodesErrorFor(rootGraphIdOf(app))?.nodeTypes,
        ).toEqual([
          {
            type: missingNodeType,
            nodeId: String(placeholder.id),
            isReplaceable: true,
            replacement,
          },
        ])
        expect(loadReplacements).toHaveBeenCalledOnce()
        expect(getReplacement).toHaveBeenCalled()
        expect(loadReplacements.mock.invocationCallOrder[0]).toBeLessThan(
          getReplacement.mock.invocationCallOrder[0],
        )

        graph.remove(placeholder)
        expect(
          missingNodesStore.missingNodesErrorFor(rootGraphIdOf(app)),
        ).toBeNull()
      } finally {
        cleanupErrorHooks()
      }
    })

    it('preserves API JSON inputs on a missing node across reload', async () => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const sourceNodeType = 'test/ApiJsonSourceNode'
      const missingNodeType = 'UninstalledInputNode'
      class ApiJsonSourceNode extends LGraphNode {
        constructor() {
          super('API JSON source')
          this.addOutput('images', 'IMAGE')
        }
      }
      class InstalledInputNode extends LGraphNode {
        constructor() {
          super('Installed input node')
          this.addInput('images', 'IMAGE')
          this.addWidget('number', 'width', 0, null, {})
          this.addWidget('text', 'caption', '', null, {})
        }
      }
      LiteGraph.registerNodeType(sourceNodeType, ApiJsonSourceNode)
      const nodeReplacementStore = useNodeReplacementStore()
      vi.spyOn(nodeReplacementStore, 'load').mockResolvedValue()
      vi.spyOn(nodeReplacementStore, 'getReplacementFor').mockReturnValue(null)

      await app.loadApiJson(
        {
          '3': {
            class_type: missingNodeType,
            inputs: {
              images: ['4', 0],
              width: 512,
              caption: 'preserved caption',
            },
            _meta: { title: 'Missing input node' },
          },
          '4': {
            class_type: sourceNodeType,
            inputs: {},
            _meta: { title: 'API JSON source' },
          },
        },
        'api-inputs',
      )

      const placeholder = graph.getNodeById(toNodeId(3))
      assert.exists(placeholder, 'Expected missing-node placeholder')
      const imageInput = placeholder.inputs.find(
        (input) => input.name === 'images',
      )
      expect(imageInput).toMatchObject({ name: 'images', type: '*' })
      expect(imageInput?.link).not.toBeNull()
      assert(imageInput?.link != null, 'Expected input link')
      expect(graph.links.get(imageInput.link)).toMatchObject({
        origin_id: toNodeId(4),
        target_id: toNodeId(3),
      })

      const serializedGraph = graph.serialize()
      const serializedPlaceholder = serializedGraph.nodes.find(
        (node) => node.id === placeholder.id,
      )
      expect(serializedPlaceholder).toMatchObject({
        widgets_values: [512, 'preserved caption'],
        widgets_values_named: {
          width: 512,
          caption: 'preserved caption',
        },
      })

      const roundTripGraph = new LGraph()
      roundTripGraph.configure({
        ...serializedGraph,
        id: roundTripGraph.id,
      })
      const roundTripPlaceholder = roundTripGraph.getNodeById(toNodeId(3))
      expect(roundTripPlaceholder?.inputs[0]).toMatchObject({
        name: 'images',
        type: '*',
        link: imageInput.link,
      })
      expect(roundTripPlaceholder?.serialize()).toMatchObject({
        widgets_values: [512, 'preserved caption'],
        widgets_values_named: {
          width: 512,
          caption: 'preserved caption',
        },
      })

      LiteGraph.registerNodeType(missingNodeType, InstalledInputNode)
      const installedGraph = new LGraph()
      installedGraph.configure({
        ...serializedGraph,
        id: installedGraph.id,
      })
      expect(
        installedGraph
          .getNodeById(toNodeId(3))
          ?.widgets?.map((widget) => widget.value),
      ).toEqual([512, 'preserved caption'])
    })

    it('retires a missing-node prompt when the active workflow applies its empty scan', async () => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const service = await useRealWorkflowService()
      const workflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/resolved.json',
          modified: 0,
          size: 0,
        }),
      )
      workflow.adoptGraph(graph)
      useWorkflowStore().activeWorkflow = workflow
      const rootGraphId = toRootGraphId(graph.id)
      useMissingNodesErrorStore().setMissingNodeTypes(rootGraphId, [
        'MissingNode',
      ])
      const errors = useExecutionErrorStore()
      errors.recordPromptError(rootGraphId, {
        type: 'missing_node_type',
        message: 'MissingNode is unavailable',
        details: '',
      })
      errors.retireResolvedMissingNodePromptError(rootGraphId)
      expect(errors.promptErrorFor(rootGraphId)?.type).toBe('missing_node_type')

      service.showPendingWarnings(undefined, { silent: true })

      expect(
        useMissingNodesErrorStore().missingNodesErrorFor(rootGraphId),
      ).toBeNull()
      expect(errors.promptErrorFor(rootGraphId)).toBeNull()
    })

    it('defers API JSON missing node warnings until they are flushed', async () => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const nodeReplacementStore = useNodeReplacementStore()
      vi.spyOn(nodeReplacementStore, 'load').mockResolvedValue()
      vi.spyOn(nodeReplacementStore, 'getReplacementFor').mockReturnValue(null)
      const missingNodesStore = useMissingNodesErrorStore()
      const workflowService = await useRealWorkflowService()
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
        prompt: {
          '1': {
            class_type: 'UninstalledDeferredNode',
            inputs: {},
            _meta: { title: 'Deferred missing node' },
          },
        },
      })

      await app.handleFile(
        createTestFile('deferred.json', 'application/json'),
        'file_drop',
        { deferWarnings: true },
      )

      const deferredWorkflow = useWorkflowStore().activeWorkflow
      expect(
        missingNodesStore.missingNodesErrorFor(rootGraphIdOf(app)),
      ).toBeNull()
      expect(deferredWorkflow?.pendingWarnings?.missingNodeTypes).toEqual([
        expect.objectContaining({ type: 'UninstalledDeferredNode' }),
      ])

      workflowService.showPendingWarnings(deferredWorkflow)

      expect(
        missingNodesStore.missingNodesErrorFor(rootGraphIdOf(app))?.nodeTypes,
      ).toEqual([expect.objectContaining({ type: 'UninstalledDeferredNode' })])
    })
  })
  describe('A1111 import', () => {
    it('clears missing node packs, which its graph swap skips clean() for', async () => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const missingNodesStore = useMissingNodesErrorStore()
      const outgoingRootGraphId = toRootGraphId(graph.id)
      missingNodesStore.setMissingNodeTypes(outgoingRootGraphId, [
        'OutgoingMissingNode',
      ])
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
        parameters: 'positive\nNegative prompt: negative\nSteps: 20',
      })
      mockImportA1111.mockImplementation(
        async (_graph, _parameters, beforeGraphClear) => {
          await beforeGraphClear?.()
          return 'imported'
        },
      )

      await app.handleFile(createTestFile('a1111.png', 'image/png'))

      expect(
        missingNodesStore.missingNodesErrorFor(outgoingRootGraphId),
      ).toBeNull()
    })

    it('keeps the missing node packs of a workflow that retains its graph', async () => {
      const graph = new LGraph()
      const owner = new ComfyWorkflow({
        path: 'workflows/retained.json',
        modified: 0,
        size: 0,
      })
      owner.adoptGraph(graph)
      useWorkflowStore().attachWorkflow(owner)
      Reflect.set(app, 'rootGraphInternal', graph)
      const missingNodesStore = useMissingNodesErrorStore()
      const retainedRootGraphId = toRootGraphId(graph.id)
      missingNodesStore.setMissingNodeTypes(retainedRootGraphId, [
        'RetainedMissingNode',
      ])
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
        parameters: 'positive\nNegative prompt: negative\nSteps: 20',
      })
      mockImportA1111.mockImplementation(
        async (_graph, _parameters, beforeGraphClear) => {
          await beforeGraphClear?.()
          return 'imported'
        },
      )

      await app.handleFile(createTestFile('a1111.png', 'image/png'))

      expect(
        missingNodesStore.missingNodesErrorFor(retainedRootGraphId)?.nodeTypes,
      ).toEqual(['RetainedMissingNode'])
    })

    it.for(['not-a1111', 'core-nodes-unavailable'] as const)(
      'keeps missing node packs when the import fails with %s',
      async (outcome) => {
        const graph = new LGraph()
        Reflect.set(app, 'rootGraphInternal', graph)
        const missingNodesStore = useMissingNodesErrorStore()
        const rootGraphId = toRootGraphId(graph.id)
        missingNodesStore.setMissingNodeTypes(rootGraphId, [
          'OutgoingMissingNode',
        ])
        vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
          parameters: 'positive\nNegative prompt: negative\nSteps: 20',
        })
        mockImportA1111.mockResolvedValue(outcome)

        await app.handleFile(createTestFile('a1111.png', 'image/png'))

        expect(
          missingNodesStore.missingNodesErrorFor(rootGraphId)?.nodeTypes,
        ).toEqual(['OutgoingMissingNode'])
      },
    )

    it('closes a failed import lifecycle and restores change tracking', async () => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
        parameters: 'positive\nNegative prompt: negative\nSteps: 20',
      })
      mockImportA1111.mockImplementation(
        async (_graph, _parameters, beforeGraphClear) => {
          await beforeGraphClear?.()
          throw new Error('A1111 import failed')
        },
      )

      await expect(
        app.handleFile(createTestFile('a1111.png', 'image/png')),
      ).rejects.toThrow('A1111 import failed')

      expect(
        mockExtensionService.invokeExtensionsAsync.mock.calls.map(
          ([hook]) => hook,
        ),
      ).toEqual(['beforeLoadGraph', 'onGraphLoadError'])
      onTestFinished(attachLegacyUI(app))
      const workflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/recovered-a1111.json',
          modified: 0,
          size: 0,
        }),
      )
      const tracker = markRaw(
        new ChangeTracker(
          workflow,
          structuredClone(graph.serialize()) as ComfyWorkflowJSON,
        ),
      )
      workflow.changeTracker = tracker
      workflow.adoptGraph(graph)
      useWorkflowStore().activeWorkflow = workflow
      graph.add(new LGraphNode('after-a1111-failure'))
      tracker.captureCanvasState()
      expect(tracker.activeState.nodes.map((node) => node.title)).toEqual([
        'after-a1111-failure',
      ])
    })
  })

  describe('graph-load FIFO across import paths', () => {
    beforeEach(() => {
      app.canvasElRef.value = document.createElement('canvas')
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
    })

    it('runs the next workflow after a load rejects', async () => {
      mockWorkflowService.afterLoadNewGraph.mockRejectedValueOnce(
        new Error('activation failed'),
      )

      const first = app.loadGraphData(createWorkflowGraphData(), true)
      const second = app.loadGraphData(createWorkflowGraphData(), true)

      await expect(first).rejects.toThrow('activation failed')
      await expect(second).resolves.toBeTruthy()
    })

    it('queues an API JSON import behind an in-flight workflow load', async () => {
      let releaseWorkflow!: () => void
      const workflowBlocked = new Promise<void>((resolve) => {
        releaseWorkflow = resolve
      })
      vi.when(mockExtensionService.invokeExtensionsAsync)
        .calledWith('beforeLoadGraph')
        .thenReturnOnce(workflowBlocked)

      const workflow = app.loadGraphData(createWorkflowGraphData(), true)
      await vi.waitFor(() =>
        expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
          'beforeLoadGraph',
        ),
      )
      const apiImport = app.loadApiJson(
        { '1': { class_type: 'KSampler', inputs: {} } },
        'queued.json',
      )
      releaseWorkflow()
      await workflow
      await apiImport

      expect(app.rootGraph.nodes).toHaveLength(1)
      expect(app.rootGraph.nodes[0].type).toBe('KSampler')
    })

    it('starts an A1111 import only after the in-flight workflow load finishes', async () => {
      let releaseWorkflow!: () => void
      vi.when(mockExtensionService.invokeExtensionsAsync)
        .calledWith('beforeLoadGraph')
        .thenReturnOnce(
          new Promise<void>((resolve) => {
            releaseWorkflow = resolve
          }),
        )
      vi.mocked(getWorkflowDataFromFile).mockImplementation(async () => {
        releaseWorkflow()
        return { parameters: 'positive\nNegative prompt: negative\nSteps: 20' }
      })
      let workflowFinishedBeforeImport: boolean | undefined
      mockImportA1111.mockImplementation(async () => {
        workflowFinishedBeforeImport =
          mockExtensionService.invokeExtensionsAsync.mock.calls.some(
            ([hook]) => hook === 'afterLoadGraph',
          )
        return 'imported'
      })

      const workflow = app.loadGraphData(createWorkflowGraphData(), true)
      await vi.waitFor(() =>
        expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
          'beforeLoadGraph',
        ),
      )
      await app.handleFile(createTestFile('queued-a1111.png', 'image/png'))
      await workflow

      expect(workflowFinishedBeforeImport).toBe(true)
    })

    it('preserves file call order when a later parse finishes first', async () => {
      let resolveFirst!: (
        value: Awaited<ReturnType<typeof getWorkflowDataFromFile>>,
      ) => void
      const firstParsed = new Promise<
        Awaited<ReturnType<typeof getWorkflowDataFromFile>>
      >((resolve) => {
        resolveFirst = resolve
      })
      const firstGraph = createWorkflowGraphData()
      firstGraph.extra = { marker: 'first' }
      const secondGraph = createWorkflowGraphData()
      secondGraph.extra = { marker: 'second' }
      vi.mocked(getWorkflowDataFromFile)
        .mockReturnValueOnce(firstParsed)
        .mockResolvedValueOnce({ workflow: secondGraph })
      const loadedMarkers: unknown[] = []
      mockExtensionService.invokeExtensionsAsync.mockImplementation(
        async (hook) => {
          if (hook === 'afterLoadGraph')
            loadedMarkers.push(app.rootGraph.extra.marker)
        },
      )

      const first = app.handleFile(
        createTestFile('first.json', 'application/json'),
      )
      const second = app.handleFile(
        createTestFile('second.json', 'application/json'),
      )
      await Promise.resolve()
      expect(app.rootGraph.extra).not.toMatchObject({ marker: 'second' })

      resolveFirst({ workflow: firstGraph })
      await Promise.all([first, second])

      expect(app.rootGraph.extra).toMatchObject({ marker: 'second' })
      expect(loadedMarkers).toEqual(['first', 'second'])
    })

    it.for([
      [0, 1, 2, 3],
      [0, 1, 3, 2],
      [0, 2, 1, 3],
      [0, 2, 3, 1],
      [0, 3, 1, 2],
      [0, 3, 2, 1],
      [1, 0, 2, 3],
      [1, 0, 3, 2],
      [1, 2, 0, 3],
      [1, 2, 3, 0],
      [1, 3, 0, 2],
      [1, 3, 2, 0],
      [2, 0, 1, 3],
      [2, 0, 3, 1],
      [2, 1, 0, 3],
      [2, 1, 3, 0],
      [2, 3, 0, 1],
      [2, 3, 1, 0],
      [3, 0, 1, 2],
      [3, 0, 2, 1],
      [3, 1, 0, 2],
      [3, 1, 2, 0],
      [3, 2, 0, 1],
      [3, 2, 1, 0],
    ])(
      'applies files in call order for completion order %s, %s, %s, %s',
      async (completionOrder) => {
        const callOrder = [0, 1, 2, 3]
        const resolvers: ((
          value: Awaited<ReturnType<typeof getWorkflowDataFromFile>>,
        ) => void)[] = []
        for (const _ of callOrder) {
          vi.mocked(getWorkflowDataFromFile).mockReturnValueOnce(
            new Promise((resolve) => {
              resolvers.push(resolve)
            }),
          )
        }
        const loadedMarkers: unknown[] = []
        mockExtensionService.invokeExtensionsAsync.mockImplementation(
          async (hook) => {
            if (hook === 'afterLoadGraph')
              loadedMarkers.push(app.rootGraph.extra.marker)
          },
        )

        const pending = callOrder.map((index) =>
          app.handleFile(
            createTestFile(`file-${index}.json`, 'application/json'),
          ),
        )
        await Promise.resolve()
        for (const index of completionOrder) {
          const graph = createWorkflowGraphData()
          graph.extra = { marker: index }
          resolvers[index]({ workflow: graph })
        }
        await Promise.all(pending)

        expect(loadedMarkers).toEqual(callOrder)
      },
    )

    it('loads the next file after an earlier metadata parse rejects', async () => {
      const parsed = createWorkflowGraphData()
      parsed.extra = { marker: 'recovered' }
      vi.mocked(getWorkflowDataFromFile)
        .mockRejectedValueOnce(new RangeError('metadata parse failed'))
        .mockResolvedValueOnce({ workflow: parsed })

      const failed = app.handleFile(createTestFile('broken.png', 'image/png'))
      const next = app.handleFile(
        createTestFile('next.json', 'application/json'),
      )

      await expect(failed).rejects.toThrow(RangeError)
      await next

      expect(app.rootGraph.extra).toMatchObject({ marker: 'recovered' })
    })

    it('allows a non-graph media file from a graph lifecycle hook', async () => {
      vi.mocked(isGraphLoadHookOrigin).mockReturnValueOnce(true)
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue(undefined)

      await expect(
        app.handleFile(createTestFile('preview.png', 'image/png')),
      ).resolves.toBeUndefined()
      expect(pasteImageNode).toHaveBeenCalled()
    })

    it.for([
      {
        name: 'workflow',
        metadata: { workflow: createWorkflowGraphData() },
      },
      {
        name: 'API prompt',
        metadata: { prompt: { '1': { class_type: 'KSampler', inputs: {} } } },
      },
      {
        name: 'A1111 parameters',
        metadata: {
          parameters: 'positive\nNegative prompt: negative\nSteps: 20',
        },
      },
    ])(
      'refuses $name metadata from a graph lifecycle hook',
      async ({ metadata }) => {
        vi.mocked(isGraphLoadHookOrigin).mockReturnValueOnce(true)
        vi.mocked(getWorkflowDataFromFile).mockResolvedValue(metadata)

        await expect(
          app.handleFile(createTestFile('nested.png', 'image/png')),
        ).resolves.toBe(false)
      },
    )

    it('cleans before extensions prepare the incoming workflow', async () => {
      app.rootGraph.add(new LGraphNode('outgoing'))
      let nodesDuringPreparation: number | undefined
      mockExtensionService.invokeExtensionsAsync.mockImplementation(
        async (hook) => {
          if (hook === 'beforeConfigureGraph')
            nodesDuringPreparation = app.rootGraph.nodes.length
        },
      )

      await app.loadGraphData(createWorkflowGraphData(), true)

      expect(nodesDuringPreparation).toBe(0)
    })
  })

  describe('last run errors', () => {
    it('reads the root graph the canvas shows, from inside its subgraph', () => {
      const subgraph = createTestSubgraph()
      const shownRootGraphId = toRootGraphId(subgraph.rootGraph.id)
      const otherRootGraph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', otherRootGraph)
      const shownErrors = {
        '1': nodeError([validationError('required_input_missing', 'clip')]),
      }
      const executionErrorStore = useExecutionErrorStore()
      executionErrorStore.recordNodeErrors(shownRootGraphId, shownErrors)
      executionErrorStore.recordExecutionError(shownRootGraphId, {
        prompt_id: 'shown-job',
        timestamp: 0,
        node_id: '1',
        node_type: 'Test',
        executed: [],
        exception_message: 'fail',
        exception_type: 'RuntimeError',
        traceback: [],
      })
      executionErrorStore.recordNodeErrors(toRootGraphId(otherRootGraph.id), {
        '2': nodeError([validationError('required_input_missing', 'vae')]),
      })
      useCanvasStore().currentGraph = subgraph

      expect({
        appNodeErrors: app.lastNodeErrors,
        appExecutionJob: app.lastExecutionError?.prompt_id,
        workspaceNodeErrors: useWorkspaceStore().lastNodeErrors,
        workspaceExecutionJob:
          useWorkspaceStore().lastExecutionError?.prompt_id,
      }).toEqual({
        appNodeErrors: shownErrors,
        appExecutionJob: 'shown-job',
        workspaceNodeErrors: shownErrors,
        workspaceExecutionJob: 'shown-job',
      })
    })
  })

  describe('clean', () => {
    it('clears missing node packs when the graph is discarded', () => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const missingNodesStore = useMissingNodesErrorStore()
      const executionErrorStore = useExecutionErrorStore()
      const discardedRootGraphId = toRootGraphId(graph.id)
      missingNodesStore.setMissingNodeTypes(discardedRootGraphId, [
        'MissingGroupNode',
      ])
      executionErrorStore.recordExecutionError(discardedRootGraphId, {
        prompt_id: 'previous-run',
        timestamp: 0,
        node_id: '1',
        node_type: 'Test',
        executed: [],
        exception_message: 'fail',
        exception_type: 'RuntimeError',
        traceback: [],
      })

      app.clean()

      expect(
        missingNodesStore.missingNodesErrorFor(discardedRootGraphId),
      ).toBeNull()
      expect(
        executionErrorStore.executionErrorFor(discardedRootGraphId),
      ).toBeNull()
    })

    it('aborts pending resource verification when it clears an owned root graph', () => {
      const graph = new LGraph()
      const owner = new ComfyWorkflow({
        path: 'workflows/cleared.json',
        modified: 0,
        size: 0,
      })
      owner.adoptGraph(graph)
      useWorkflowStore().attachWorkflow(owner)
      Reflect.set(app, 'rootGraphInternal', graph)
      const clearedRootGraphId = toRootGraphId(graph.id)
      const models =
        useMissingModelStore().restartVerification(clearedRootGraphId)
      const media =
        useMissingMediaStore().restartVerification(clearedRootGraphId)

      app.clean()

      expect([models.signal.aborted, media.signal.aborted]).toEqual([
        true,
        true,
      ])
    })

    it('drops the run errors of an owned root graph it clears under its id', () => {
      const graph = new LGraph()
      const owner = new ComfyWorkflow({
        path: 'workflows/cleared-owned.json',
        modified: 0,
        size: 0,
      })
      owner.adoptGraph(graph)
      useWorkflowStore().attachWorkflow(owner)
      Reflect.set(app, 'rootGraphInternal', graph)
      const nodeErrors = {
        '1': nodeError([validationError('required_input_missing', 'clip')]),
      }
      const executionErrorStore = useExecutionErrorStore()
      const rootGraphId = toRootGraphId(graph.id)
      executionErrorStore.recordNodeErrors(rootGraphId, nodeErrors)

      app.clean()

      expect([
        graph.id,
        executionErrorStore.nodeErrorsFor(rootGraphId),
      ]).toEqual([rootGraphId, null])
    })

    it('drops the resource candidates of an owned root graph it clears', () => {
      const graph = new LGraph()
      const owner = new ComfyWorkflow({
        path: 'workflows/cleared-resources.json',
        modified: 0,
        size: 0,
      })
      owner.adoptGraph(graph)
      useWorkflowStore().attachWorkflow(owner)
      Reflect.set(app, 'rootGraphInternal', graph)
      const rootGraphId = toRootGraphId(graph.id)
      useMissingModelStore().setMissingModels(rootGraphId, [
        {
          nodeId: '4',
          nodeType: 'CheckpointLoaderSimple',
          widgetName: 'ckpt_name',
          isAssetSupported: false,
          name: 'gone.safetensors',
          isMissing: true,
        },
      ])
      useMissingMediaStore().setMissingMedia(rootGraphId, [
        {
          nodeId: '5',
          nodeType: 'LoadImage',
          widgetName: 'image',
          mediaType: 'image',
          name: 'gone.png',
          isMissing: true,
        },
      ])
      useErrorOverlayStore().showErrorOverlay(rootGraphId)

      app.clean()

      expect([
        useMissingModelStore().missingModelCandidatesFor(rootGraphId),
        useMissingMediaStore().missingMediaCandidatesFor(rootGraphId),
        useErrorOverlayStore().isErrorOverlayOpenFor(rootGraphId),
      ]).toEqual([null, null, false])
    })

    it('keeps the id and run errors of a second live copy it reloads in place', async () => {
      const serializedId = '6f1d3c2a-8b4e-4f7a-9c0d-1e2f3a4b5c6d'
      const data = { ...createWorkflowGraphData(), id: serializedId }
      const configured: SerialisableGraph = {
        id: serializedId,
        revision: 0,
        version: 1,
        state: {
          lastGroupId: 0,
          lastNodeId: 0,
          lastLinkId: 0,
          lastRerouteId: 0,
        },
        nodes: [],
        links: [],
      }
      const first = new LGraph()
      first.configure(structuredClone(configured))
      const second = new LGraph()
      second.configure(structuredClone(configured))
      const owner = new ComfyWorkflow({
        path: 'workflows/second-copy.json',
        modified: 0,
        size: 0,
      })
      owner.adoptGraph(second)
      useWorkflowStore().attachWorkflow(owner)
      Reflect.set(app, 'rootGraphInternal', second)
      const secondRootGraphId = toRootGraphId(second.id)
      const nodeErrors = {
        '1': nodeError([validationError('required_input_missing', 'clip')]),
      }
      const executionErrorStore = useExecutionErrorStore()
      executionErrorStore.recordNodeErrors(secondRootGraphId, nodeErrors)

      await app.loadGraphData(structuredClone(data), true, false, owner)

      expect({
        firstId: first.id,
        secondId: second.id,
        secondErrors: executionErrorStore.nodeErrorsFor(
          toRootGraphId(second.id),
        ),
      }).toEqual({
        firstId: data.id,
        secondId: secondRootGraphId,
        secondErrors: nodeErrors,
      })
    })

    it('takes the id of a different workflow it loads in place', async () => {
      const incomingId = '0b6e1f7c-3d2a-4c5b-8e9f-a1b2c3d4e5f6'
      const graph = new LGraph()
      const owner = new ComfyWorkflow({
        path: 'workflows/replaced-in-place.json',
        modified: 0,
        size: 0,
      })
      owner.adoptGraph(graph)
      useWorkflowStore().attachWorkflow(owner)
      Reflect.set(app, 'rootGraphInternal', graph)

      await app.loadGraphData(
        { ...createWorkflowGraphData(), id: incomingId },
        true,
        false,
        owner,
      )

      expect(graph.id).toBe(incomingId)
    })

    it('keeps flagging node errors on the root graph it clears for reuse', async () => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const executionErrorStore = useExecutionErrorStore()
      executionErrorStore.syncLegacyErrorFlags(graph)

      app.clean()
      const node = new LGraphNode('Reused')
      graph.add(node)
      executionErrorStore.recordNodeErrors(toRootGraphId(graph.id), {
        [String(node.id)]: nodeError([
          validationError('required_input_missing', 'clip'),
        ]),
      })
      await nextTick()

      expect(node.has_errors).toBe(true)
    })

    it('drops the diagnostics of an unowned root graph the app replaces', () => {
      const previous = new LGraph()
      Reflect.set(app, 'rootGraphInternal', previous)
      const executionErrorStore = useExecutionErrorStore()
      const previousRootGraphId = toRootGraphId(previous.id)
      executionErrorStore.recordNodeErrors(previousRootGraphId, {
        '1': nodeError([validationError('required_input_missing', 'clip')]),
      })

      app.activateRootGraph(new LGraph())

      expect(executionErrorStore.nodeErrorsFor(previousRootGraphId)).toBeNull()
    })

    it('records run errors after clearing the current workflow', () => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const executionErrorStore = useExecutionErrorStore()

      app.clean()
      executionErrorStore.recordExecutionError(rootGraphIdOf(app), {
        prompt_id: 'after-clear',
        timestamp: 0,
        node_id: '1',
        node_type: 'Test',
        executed: [],
        exception_message: 'fail',
        exception_type: 'RuntimeError',
        traceback: [],
      })

      expect(
        executionErrorStore.executionErrorFor(rootGraphIdOf(app))?.prompt_id,
      ).toBe('after-clear')
    })
  })

  describe('workflow tab switching', () => {
    const workflowAId = '11111111-1111-4111-8111-111111111111'
    const workflowBId = '22222222-2222-4222-8222-222222222222'

    const failedKSamplerErrors: Record<string, NodeError> = {
      '1': {
        errors: [
          {
            type: 'value_bigger_than_max',
            message: 'Value 200 bigger than max of 100',
            details: 'steps',
            extra_info: { input_name: 'steps' },
          },
        ],
        dependent_outputs: [],
        class_type: 'KSampler',
      },
    }

    function workflowGraphData(id: string): ComfyWorkflowJSON {
      return { ...createWorkflowGraphData(), id }
    }

    async function switchToWorkflow(
      workflow: ComfyWorkflow,
      workflowId: string,
    ) {
      await app.loadGraphData(
        workflowGraphData(workflowId),
        true,
        false,
        workflow,
      )
    }

    it('does not open the visible workflow overlay for a background run error', () => {
      const workflowA = markLoaded(
        new ComfyWorkflow({ path: 'workflows/a.json', modified: 0, size: 0 }),
      )
      const workflowB = markLoaded(
        new ComfyWorkflow({ path: 'workflows/b.json', modified: 0, size: 0 }),
      )
      workflowA.changeTracker.activeState = workflowGraphData(workflowAId)
      workflowB.changeTracker.activeState = workflowGraphData(workflowBId)

      useExecutionStore().storeJob({
        nodes: ['1'],
        id: 'job-b',
        promptOutput: {},
        workflow: workflowB,
        mode: 'graph',
      })
      useExecutionErrorStore()

      const addEventListener = vi.spyOn(api, 'addEventListener')
      Reflect.apply(Reflect.get(app, 'addApiUpdateHandlers'), app, [])
      const executionErrorHandler = addEventListener.mock.calls.find(
        ([event]) => event === 'execution_error',
      )?.[1] as EventListener | undefined

      executionErrorHandler?.(
        new CustomEvent('execution_error', {
          detail: {
            prompt_id: 'job-b',
            node_id: '1',
            node_type: 'TestNode',
            exception_message: 'boom',
            exception_type: 'RuntimeError',
            traceback: [],
          },
        }),
      )

      expect(executionErrorHandler).toBeTypeOf('function')
      expect(
        useErrorOverlayStore().isErrorOverlayOpenFor(
          toRootGraphId(workflowAId),
        ),
      ).toBe(false)
    })

    it.for([
      {
        event: 'execution_start',
        dispatch: () =>
          api.dispatchCustomEvent('execution_start', {
            prompt_id: 'job-b',
            timestamp: 0,
          }),
      },
    ])(
      'routes $event callbacks to the background job graph',
      ({ dispatch }) => {
        const visible = new LGraph()
        const background = new LGraph()
        const visibleNode = new LGraphNode('visible')
        const backgroundNode = new LGraphNode('background')
        visibleNode.onExecutionStart = () => {
          visibleNode.title = 'updated'
        }
        visibleNode.onExecuted = () => {
          visibleNode.title = 'updated'
        }
        backgroundNode.onExecutionStart = () => {
          backgroundNode.title = 'updated'
        }
        backgroundNode.onExecuted = () => {
          backgroundNode.title = 'updated'
        }
        visible.add(visibleNode)
        background.add(backgroundNode)
        const workflowA = markLoaded(
          new ComfyWorkflow({ path: 'workflows/a.json', modified: 0, size: 0 }),
        )
        const workflowB = markLoaded(
          new ComfyWorkflow({ path: 'workflows/b.json', modified: 0, size: 0 }),
        )
        workflowA.adoptGraph(visible)
        workflowB.adoptGraph(background)
        useWorkflowStore().activeWorkflow = workflowA
        Reflect.set(app, 'rootGraphInternal', visible)
        useExecutionStore().registerJobOwner('job-b', workflowB)
        Reflect.apply(Reflect.get(app, 'addApiUpdateHandlers'), app, [])

        dispatch()

        expect([visibleNode.title, backgroundNode.title]).toEqual([
          'visible',
          'updated',
        ])
      },
    )

    it('keeps outputs and previews of a background run off the visible workflow', () => {
      const graph = new LGraph()
      graph.add(new LGraphNode('output'))
      Reflect.set(app, 'rootGraphInternal', graph)
      const workflowA = markLoaded(
        new ComfyWorkflow({ path: 'workflows/a.json', modified: 0, size: 0 }),
      )
      const workflowB = markLoaded(
        new ComfyWorkflow({ path: 'workflows/b.json', modified: 0, size: 0 }),
      )
      useWorkflowStore().activeWorkflow = workflowA
      useExecutionStore().storeJob({
        nodes: ['1'],
        id: 'job-a',
        promptOutput: {},
        workflow: workflowA,
        mode: 'graph',
      })
      useExecutionStore().storeJob({
        nodes: ['1'],
        id: 'job-b',
        promptOutput: {},
        workflow: workflowB,
        mode: 'graph',
      })

      vi.spyOn(URL, 'createObjectURL').mockImplementation(
        (blob) => `blob:${blob instanceof Blob ? blob.size : 0}`,
      )
      const addEventListener = vi.spyOn(api, 'addEventListener')
      Reflect.apply(Reflect.get(app, 'addApiUpdateHandlers'), app, [])
      function handlerFor(event: string) {
        return addEventListener.mock.calls.find(
          ([name]) => name === event,
        )?.[1] as EventListener | undefined
      }
      function executedEvent(jobId: string) {
        return new CustomEvent('executed', {
          detail: {
            node: '1',
            display_node: '1',
            prompt_id: jobId,
            output: { text: [jobId] },
          },
        })
      }
      function previewEvent(jobId: string, blobText: string) {
        return new CustomEvent('b_preview_with_metadata', {
          detail: {
            blob: new Blob([blobText]),
            nodeId: '1',
            parentNodeId: '1',
            displayNodeId: '1',
            realNodeId: '1',
            jobId,
          },
        })
      }

      useExecutionStore().activeJobId = 'job-a'
      handlerFor('executed')?.(executedEvent('job-a'))
      handlerFor('b_preview_with_metadata')?.(previewEvent('job-a', 'a'))
      handlerFor('executed')?.(executedEvent('job-b'))
      handlerFor('b_preview_with_metadata')?.(previewEvent('job-b', 'bb'))

      const nodeOutputStore = useNodeOutputStore()
      const executionId = createNodeExecutionId([1])
      expect(nodeOutputStore.getNodeOutputByExecutionId(executionId)).toEqual({
        text: ['job-a'],
      })
      expect(
        nodeOutputStore.getNodePreviewImagesByExecutionId(executionId),
      ).toEqual(['blob:1'])
    })

    it('routes unmapped outputs and previews by the frame workflow id alone', () => {
      const graph = new LGraph()
      graph.add(new LGraphNode('output'))
      Reflect.set(app, 'rootGraphInternal', graph)
      const workflowA = markLoaded(
        new ComfyWorkflow({ path: 'workflows/a.json', modified: 0, size: 0 }),
      )
      workflowA.changeTracker.activeState = workflowGraphData(workflowAId)
      useWorkflowStore().activeWorkflow = workflowA

      vi.spyOn(URL, 'createObjectURL').mockImplementation(
        (blob) => `blob:${blob instanceof Blob ? blob.size : 0}`,
      )
      const addEventListener = vi
        .spyOn(api, 'addEventListener')
        .mockImplementation(() => {})
      vi.spyOn(api, 'init').mockResolvedValue()
      Reflect.apply(Reflect.get(app, 'addApiUpdateHandlers'), app, [])
      function handlerFor(event: Parameters<typeof api.addEventListener>[0]) {
        const handler = addEventListener.mock.calls.find(
          ([name]) => name === event,
        )?.[1]
        if (typeof handler !== 'function')
          throw new Error('Expected registered function handler')
        return handler
      }
      function executedEvent(jobId: string, workflowId: string) {
        return new CustomEvent('executed', {
          detail: {
            node: '1',
            display_node: '1',
            prompt_id: jobId,
            workflow_id: workflowId,
            output: { text: [jobId] },
          },
        })
      }
      function previewEvent(
        jobId: string,
        blobText: string,
        workflowId: string,
      ) {
        return new CustomEvent('b_preview_with_metadata', {
          detail: {
            blob: new Blob([blobText]),
            nodeId: '1',
            parentNodeId: '1',
            displayNodeId: '1',
            realNodeId: '1',
            jobId,
            workflowId,
          },
        })
      }

      const executionStore = useExecutionStore()
      executionStore.activeJobId = 'job-own-output'
      handlerFor('executed')(executedEvent('job-own-output', workflowAId))
      executionStore.activeJobId = 'job-own-preview'
      handlerFor('b_preview_with_metadata')(
        previewEvent('job-own-preview', 'a', workflowAId),
      )
      executionStore.activeJobId = 'job-foreign-output'
      handlerFor('executed')(executedEvent('job-foreign-output', workflowBId))
      executionStore.activeJobId = 'job-foreign-preview'
      handlerFor('b_preview_with_metadata')(
        previewEvent('job-foreign-preview', 'bb', workflowBId),
      )

      const nodeOutputStore = useNodeOutputStore()
      const executionId = createNodeExecutionId([1])
      expect(
        nodeOutputStore.getNodeOutputByExecutionId(executionId),
        "the later foreign output must not overwrite the visible tab's",
      ).toEqual({ text: ['job-own-output'] })
      expect(
        nodeOutputStore.getNodePreviewImagesByExecutionId(executionId),
      ).toEqual(['blob:1'])
    })

    it('restores the failed run state when returning to a workflow tab', async () => {
      await useRealWorkflowService()
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)

      const workflowA = markLoaded(
        new ComfyWorkflow({ path: 'workflows/a.json', modified: 0, size: 0 }),
      )
      const workflowB = markLoaded(
        new ComfyWorkflow({ path: 'workflows/b.json', modified: 0, size: 0 }),
      )
      useWorkflowStore().attachWorkflow(workflowA)
      useWorkflowStore().attachWorkflow(workflowB)
      await switchToWorkflow(workflowA, workflowAId)

      const executionErrorStore = useExecutionErrorStore()
      executionErrorStore.recordNodeErrors(
        rootGraphIdOf(app),
        failedKSamplerErrors,
      )

      await switchToWorkflow(workflowB, workflowBId)

      expect(executionErrorStore.nodeErrorsFor(rootGraphIdOf(app))).toBeNull()

      await switchToWorkflow(workflowA, workflowAId)

      expect(executionErrorStore.nodeErrorsFor(rootGraphIdOf(app))).toEqual(
        failedKSamplerErrors,
      )
    })

    it('gives each imported workflow its own restorable run errors', async () => {
      const workflowService = await useRealWorkflowService()
      const workflowStore = useWorkflowStore()
      workflowStore.provideChangeTracker(ChangeTracker)
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      Reflect.set(mockCanvas, 'ds', { scale: 1, offset: [0, 0] })
      vi.mocked(workflowStore.createNewTemporary).mockRestore()
      vi.mocked(workflowStore.getWorkflowByPath).mockRestore()
      vi.mocked(workflowStore.isActive).mockRestore()
      vi.mocked(workflowStore.openWorkflow).mockRestore()

      await app.loadApiJson({}, 'api-a')
      const importedA = useWorkflowStore().activeWorkflow
      const importedAId = importedA?.activeState.id
      assert.exists(
        importedA,
        'Expected the first imported workflow to have an id',
      )
      assert(importedAId, 'Expected the first imported workflow to have an id')
      expect(importedAId).not.toBe(zeroUuid)
      expect(importedAId).toBe(graph.id)

      const executionErrorStore = useExecutionErrorStore()
      executionErrorStore.recordNodeErrors(
        rootGraphIdOf(app),
        failedKSamplerErrors,
      )

      await app.loadApiJson({}, 'api-b')
      const importedBId = useWorkflowStore().activeWorkflow?.activeState.id
      expect(importedBId).not.toBe(zeroUuid)
      expect(importedBId).not.toBe(importedAId)
      expect(executionErrorStore.nodeErrorsFor(rootGraphIdOf(app))).toBeNull()

      await expect(workflowService.openWorkflow(importedA)).resolves.toBe(true)

      expect(app.rootGraph).toBe(importedA.graph)
      expect(executionErrorStore.nodeErrorsFor(rootGraphIdOf(app))).toEqual(
        failedKSamplerErrors,
      )
    })

    it.for([
      {
        source: 'a pasted workflow that fails validation',
        load: (app: ComfyApp) => {
          useSettingStore().settingValues['Comfy.Validation.Workflows'] = true
          mockValidateWorkflow.mockRejectedValueOnce(
            new Error('workflow validation blew up'),
          )
          return expect(
            app.loadGraphData(createWorkflowGraphData()),
          ).resolves.toBe(false)
        },
      },
      {
        source: 'an API JSON import that fails',
        load: (app: ComfyApp) => {
          vi.spyOn(useNodeReplacementStore(), 'load').mockRejectedValueOnce(
            new Error('replacement lookup failed'),
          )
          return expect(app.loadApiJson({}, 'broken.json')).rejects.toThrow(
            'replacement lookup failed',
          )
        },
      },
    ])('shows the open workflow again after $source', async ({ load }) => {
      await useRealWorkflowService()
      const workflowStore = useWorkflowStore()
      workflowStore.provideChangeTracker(ChangeTracker)
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      app.canvasElRef.value = document.createElement('canvas')
      Reflect.set(mockCanvas, 'ds', createTestDragAndScale())
      vi.mocked(workflowStore.createNewTemporary).mockRestore()
      vi.mocked(workflowStore.getWorkflowByPath).mockRestore()
      vi.mocked(workflowStore.isActive).mockRestore()
      vi.mocked(workflowStore.openWorkflow).mockRestore()
      await app.loadApiJson({}, 'api-open')
      const open = workflowStore.activeWorkflow
      assert.exists(open?.graph)
      assert.exists(open.changeTracker)

      await load(app)

      expect(workflowStore.activeWorkflow).toBe(open)
      expect(app.rootGraph).toBe(open.graph)
      expect(isCanvasOwner(open.changeTracker)).toBe(true)
    })

    it.for([
      {
        path: 'a clean load',
        show: ({ app }: ShowGraph) =>
          app.loadGraphData(createWorkflowGraphData(), true, true, null),
      },
      {
        path: 'a switch to a retained tab',
        show: ({ service, retained }: ShowGraph) =>
          service.openWorkflow(retained),
      },
    ])(
      'shows none of the previous tab warnings after $path',
      async ({ show }) => {
        const service = await useRealWorkflowService()
        const workflowStore = useWorkflowStore()
        workflowStore.provideChangeTracker(ChangeTracker)
        Reflect.set(app, 'rootGraphInternal', new LGraph())
        app.canvasElRef.value = document.createElement('canvas')
        Reflect.set(mockCanvas, 'ds', createTestDragAndScale())
        vi.mocked(workflowStore.createNewTemporary).mockRestore()
        vi.mocked(workflowStore.getWorkflowByPath).mockRestore()
        vi.mocked(workflowStore.isActive).mockRestore()
        vi.mocked(workflowStore.openWorkflow).mockRestore()
        await app.loadApiJson({}, 'api-retained')
        const retained = workflowStore.activeWorkflow
        assert.exists(retained)
        await app.loadApiJson({}, 'api-visible')
        const shownBefore = app.rootGraph
        const shownBeforeId = rootGraphIdOf(app)
        const missingModelStore = useMissingModelStore()
        missingModelStore.setMissingModels(shownBeforeId, [
          {
            nodeId: createNodeExecutionId([1]),
            nodeType: 'CheckpointLoaderSimple',
            widgetName: 'ckpt_name',
            name: 'model.safetensors',
            isAssetSupported: false,
            isMissing: true,
          },
        ])

        await show({ app, service, retained })

        expect(app.rootGraph).not.toBe(shownBefore)
        expect(app.rootGraph).toBe(workflowStore.activeWorkflow?.graph)
        expect(
          missingModelStore.missingModelCandidatesFor(rootGraphIdOf(app)),
        ).toBeNull()
        expect(
          missingModelStore.missingModelCandidatesFor(shownBeforeId),
        ).toHaveLength(1)
      },
    )

    it('reuses the active workflow when importing the same file again', async () => {
      await useRealWorkflowService()
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const importedWorkflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/repeat.json',
          modified: 0,
          size: -1,
        }),
      )
      vi.mocked(useWorkflowStore().createNewTemporary).mockImplementation(
        (_path, workflowData) => {
          if (workflowData) {
            importedWorkflow.changeTracker.activeState = workflowData
          }
          return importedWorkflow
        },
      )
      vi.mocked(useWorkflowStore().getWorkflowByPath).mockImplementation(
        () => useWorkflowStore().activeWorkflow,
      )
      vi.mocked(useWorkflowStore().isActive).mockImplementation(
        (workflow) => useWorkflowStore().activeWorkflow === workflow,
      )

      await app.loadApiJson({}, 'repeat')
      const activeWorkflow = useWorkflowStore().activeWorkflow
      await app.loadApiJson({}, 'repeat')

      expect(useWorkflowStore().activeWorkflow).toBe(activeWorkflow)
    })

    describe('an import onto a visible canvas', () => {
      const importPaths = [
        {
          path: 'API JSON',
          importFile: (app: ComfyApp) =>
            app.loadApiJson(
              { '1': { class_type: 'test/ImportCameraNode', inputs: {} } },
              'import-camera',
            ),
        },
        {
          path: 'A1111',
          importFile: async (app: ComfyApp) => {
            vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
              parameters: 'positive\nNegative prompt: negative\nSteps: 20',
            })
            mockImportA1111.mockImplementation(
              async (_graph, _parameters, beforeGraphClear) => {
                const graph = await beforeGraphClear?.()
                assert(graph)
                graph.add(new LGraphNode('imported'))
                return 'imported'
              },
            )
            await app.handleFile(
              createTestFile('import-camera.png', 'image/png'),
            )
          },
        },
      ]

      beforeEach(async () => {
        await useRealWorkflowService()
        const workflowStore = useWorkflowStore()
        workflowStore.provideChangeTracker(ChangeTracker)
        vi.mocked(workflowStore.createNewTemporary).mockRestore()
        vi.mocked(workflowStore.getWorkflowByPath).mockRestore()
        vi.mocked(workflowStore.isActive).mockRestore()
        vi.mocked(workflowStore.openWorkflow).mockRestore()
        useSettingStore().settingValues['Comfy.EnableWorkflowViewRestore'] =
          true
        LiteGraph.registerNodeType(
          'test/ImportCameraNode',
          class extends LGraphNode {},
        )
        onTestFinished(() => {
          delete LiteGraph.registered_node_types['test/ImportCameraNode']
        })
        const canvasElement = createTestCanvasElement({
          cssSize: [800, 600],
          visible: true,
        })
        document.body.append(canvasElement)
        onTestFinished(() => canvasElement.remove())
        app.canvasElRef.value = canvasElement
        Reflect.set(app, 'rootGraphInternal', new LGraph())
        const ds = createTestDragAndScale()
        Reflect.set(mockCanvas, 'ds', ds)
        Reflect.set(mockCanvas, 'visible_area', ds.visible_area)
        Reflect.set(mockCanvas, 'bgcanvas', createTestCanvasElement())
        vi.mocked(mockCanvas.setGraph).mockImplementation((graph) => {
          Reflect.set(mockCanvas, 'graph', graph)
        })
        useCanvasStore().canvas = mockCanvas
      })

      it.for(importPaths)(
        'shows the nodes of a repeated $path import into its active tab instead of the camera saved when leaving it',
        async ({ importFile }) => {
          await importFile(app)
          const importedTab = useWorkflowStore().activeWorkflow
          mockCanvas.ds.offset = [-5000, -5000]

          await importFile(app)

          expect(useWorkflowStore().activeWorkflow).toBe(importedTab)
          const [importedNode] = app.rootGraph.nodes
          mockCanvas.ds.computeVisibleArea(undefined)
          expect(
            mockCanvas.ds.visible_area.containsRect(importedNode.boundingRect),
          ).toBe(true)
        },
      )

      it.for(importPaths)(
        'keeps the camera when an import through $path lands its nodes in the current view',
        async ({ importFile }) => {
          mockCanvas.ds.offset = [0, 0]
          mockCanvas.ds.scale = 1

          await importFile(app)

          expect({
            offset: [...mockCanvas.ds.offset],
            scale: mockCanvas.ds.scale,
          }).toEqual({ offset: [0, 0], scale: 1 })
        },
      )

      it.for(importPaths)(
        'fits an import through $path whose nodes land only under a side panel into the uncovered canvas',
        async ({ importFile }) => {
          const sidePanel = document.createElement('div')
          sidePanel.id = 'last-side-panel'
          sidePanel.getBoundingClientRect = () => new DOMRect(380, 0, 420, 600)
          document.body.append(sidePanel)
          onTestFinished(() => sidePanel.remove())
          mockCanvas.ds.offset = [400, 0]
          mockCanvas.ds.scale = 1

          await importFile(app)

          const [importedNode] = app.rootGraph.nodes
          mockCanvas.ds.computeVisibleArea([0, 0, 380, 600])
          expect(
            mockCanvas.ds.visible_area.containsRect(importedNode.boundingRect),
          ).toBe(true)
        },
      )
    })
  })

  describe('socket handlers', () => {
    it('keeps a model download that arrives as the socket starts', async () => {
      vi.spyOn(api, 'init').mockImplementation(async () => {
        api.dispatchCustomEvent('model_download', {
          status: 'downloading',
          name: 'my_style_v2.safetensors',
          dir: 'loras',
          index: 1,
          count: 1,
          bytes_downloaded: 1,
          bytes_total: 2,
          progress: 0.5,
          prompt_id: 'job-1',
        })
      })

      Reflect.apply(Reflect.get(app, 'addApiUpdateHandlers'), app, [])

      expect(api.init).toHaveBeenCalledOnce()
      expect(useJobModelDownloadStore().downloadFor('job-1')?.progress).toBe(
        0.5,
      )
    })

    it('offers replacements that arrive after the workflow loaded', async () => {
      useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] = true
      LiteGraph.registerNodeType(
        'BatchImagesNode',
        class BatchImagesNode extends LGraphNode {},
      )
      class ImageBatch extends LGraphNode {
        static override nodeData = { name: 'ImageBatch', deprecated: true }
      }
      const graph = new LGraph()
      graph.add(new ImageBatch('ImageBatch', 'ImageBatch'))
      Reflect.set(app, 'rootGraphInternal', graph)
      useMissingNodesErrorStore().setMissingNodeTypes(toRootGraphId(graph.id), [
        { type: 'LegacyResize', nodeId: '4', isReplaceable: false },
      ])
      const loadedWorkflow = useWorkflowStore().createTemporary('loaded.json')
      loadedWorkflow.adoptGraph(graph)
      const backgroundWorkflow =
        useWorkflowStore().createTemporary('background.json')
      backgroundWorkflow.pendingWarnings = {
        missingNodeTypes: [
          { type: 'LegacyResize', nodeId: '7', isReplaceable: false },
        ],
      }
      useWorkflowStore().openWorkflowsInBackground({
        right: [loadedWorkflow.path, backgroundWorkflow.path],
      })
      const replacementStore = useNodeReplacementStore()
      let finishLoading = () => {}
      vi.spyOn(replacementStore, 'load').mockReturnValue(
        new Promise<void>((resolve) => {
          finishLoading = resolve
        }),
      )
      vi.spyOn(api, 'init').mockResolvedValue()
      const addEventListener = vi.spyOn(api, 'addEventListener')
      Reflect.apply(Reflect.get(app, 'addApiUpdateHandlers'), app, [])
      const listeners = [...addEventListener.mock.calls]
      onTestFinished(() => {
        for (const [event, listener] of listeners)
          api.removeEventListener(event, listener)
      })
      const featureFlagsHandler = listeners.find(
        ([event]) => event === 'feature_flags',
      )?.[1] as EventListener | undefined

      const handled = featureFlagsHandler?.(new CustomEvent('feature_flags'))
      const resizeReplacement = {
        new_node_id: 'ImageScale',
        old_node_id: 'LegacyResize',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      }
      replacementStore.replacements = {
        ImageBatch: [
          {
            new_node_id: 'BatchImagesNode',
            old_node_id: 'ImageBatch',
            old_widget_ids: null,
            input_mapping: null,
            output_mapping: null,
          },
        ],
        LegacyResize: [resizeReplacement],
      }
      finishLoading()
      await handled

      expect(
        useDeprecatedNodesStore().nodeTypes.map((nodeType) =>
          typeof nodeType === 'string' ? nodeType : nodeType.type,
        ),
      ).toEqual(['ImageBatch'])
      expect(
        useMissingNodesErrorStore().missingNodesErrorFor(
          toRootGraphId(graph.id),
        )?.nodeTypes,
      ).toEqual([
        {
          type: 'LegacyResize',
          nodeId: '4',
          isReplaceable: true,
          replacement: resizeReplacement,
        },
      ])
      expect(backgroundWorkflow.pendingWarnings.missingNodeTypes).toEqual([
        {
          type: 'LegacyResize',
          nodeId: '7',
          isReplaceable: true,
          replacement: resizeReplacement,
        },
      ])
    })
  })

  describe('refreshComboInNodes', () => {
    it('shows success toast and removes the pending toast after node defs reload', async () => {
      app.vueAppReady = true
      vi.spyOn(app, 'reloadNodeDefs').mockResolvedValue(true)

      await app.refreshComboInNodes()

      expect(useToast().info).toHaveBeenCalledWith(t('g.update'), {
        description: t('toastMessages.updateRequested'),
      })
      expect(useToast().toasts).toEqual([
        expect.objectContaining({ kind: 'success' }),
      ])
    })

    it('shows failure toast, removes the pending toast, and rethrows reload failures', async () => {
      app.vueAppReady = true
      const error = new Error('object_info failed')
      vi.spyOn(app, 'reloadNodeDefs').mockRejectedValue(error)

      await expect(app.refreshComboInNodes()).rejects.toThrow(error)

      expect(useToast().toasts).toEqual([
        expect.objectContaining({ kind: 'error' }),
      ])
    })

    it('shows the failure toast, not the success one, and answers false when the reload refuses the definitions', async () => {
      app.vueAppReady = true
      vi.spyOn(app, 'reloadNodeDefs').mockResolvedValue(false)

      await expect(app.refreshComboInNodes()).resolves.toBe(false)

      expect(useToast().toasts).toEqual([
        expect.objectContaining({ kind: 'error' }),
      ])
    })
  })

  describe('registerNodesFromDefs', () => {
    function nodeDefs(count: number): Record<string, ComfyNodeDef> {
      return Object.fromEntries(
        Array.from({ length: count }, (_, index) => [
          `Node${index}`,
          {
            name: `Node${index}`,
            display_name: `Node ${index}`,
            category: 'test',
            description: '',
            input: {},
            output: [],
            output_node: false,
            python_module: 'test',
          },
        ]),
      )
    }

    it('finishes a registration that waits for a definition added by an extension', async () => {
      mockExtensionService.invokeExtensionsAsync.mockImplementationOnce(
        async (_method: string, defs: Record<string, ComfyNodeDef>) => {
          defs.Custom = { ...defs.Node0, name: 'Custom' }
        },
      )
      let releaseNode0 = () => {}
      const customRegistered = new Promise<void>((resolve) => {
        releaseNode0 = resolve
      })
      const registered: string[] = []
      vi.spyOn(app, 'registerNodeDef').mockImplementation(async (nodeId) => {
        if (nodeId === 'Node0') await customRegistered
        if (nodeId === 'Custom') releaseNode0()
        registered.push(nodeId)
      })

      await app.registerNodesFromDefs(nodeDefs(100))

      expect(registered).toHaveLength(101)
      expect(registered.at(-1)).toBe('Node0')
    })

    it('finishes a registration started from inside addCustomNodeDefs', async () => {
      mockExtensionService.invokeExtensionsAsync.mockImplementationOnce(
        async () => {
          await app.registerNodesFromDefs({ Nested: nodeDefs(1).Node0 })
        },
      )
      const registered: string[] = []
      vi.spyOn(app, 'registerNodeDef').mockImplementation(async (nodeId) => {
        registered.push(nodeId)
      })

      await app.registerNodesFromDefs(nodeDefs(1))

      expect(registered).toEqual(['Nested', 'Node0'])
    })
  })

  describe('reloadNodeDefs', () => {
    it('preserves Custom Combo choices built from its option widgets', async () => {
      const rootGraph = createTestRootGraph()
      Reflect.set(app, 'rootGraphInternal', rootGraph)
      vi.spyOn(app, 'registerNodeDef').mockResolvedValue(undefined)
      const defs: Record<string, ComfyNodeDef> = {
        CustomCombo: {
          name: 'CustomCombo',
          display_name: 'Custom Combo',
          category: 'utils',
          python_module: 'nodes',
          description: '',
          input: {
            required: { choice: ['COMBO', { options: [] }] },
            optional: {},
          },
          output: ['STRING', 'INT'],
          output_name: ['STRING', 'INDEX'],
          output_tooltips: [],
          output_node: false,
          deprecated: false,
          experimental: false,
        },
      }

      class CustomComboNode extends LGraphNode {
        constructor() {
          super('Custom Combo', 'CustomCombo')
          this.addWidget('combo', 'choice', '', () => {}, { values: [] })
        }
      }
      await customWidgetsExtension.beforeRegisterNodeDef?.(
        CustomComboNode,
        defs.CustomCombo,
        app,
      )
      const node = new CustomComboNode()
      node.onNodeCreated?.()
      rootGraph.add(node)
      const choice = node.widgets![0]
      node.widgets![2].value = '1'
      node.widgets![3].value = '2'
      node.widgets![4].value = '3'
      choice.value = '2'

      await app.reloadNodeDefs(defs)

      expect(choice.options.values).toEqual(['1', '2', '3'])
      expect(choice.value).toBe('2')

      node.widgets![2].value = 'edited'

      expect(choice.options.values).toEqual(['edited', '2', '3'])
      expect(choice.value).toBe('2')
    })

    it('syncs refreshed combo options into promoted combo host state', async () => {
      const initialOptions = ['missing.safetensors']
      const refreshedOptions = ['missing.safetensors', 'present.safetensors']

      const rootGraph = createTestRootGraph()
      const subgraph = createTestSubgraph({
        rootGraph,
        inputs: [{ name: 'ckpt_name', type: '*' }],
      })

      const interiorNode = new LGraphNode(
        'CheckpointLoaderSimple',
        'CheckpointLoaderSimple',
      )
      const interiorInput = interiorNode.addInput('ckpt_name', '*')
      interiorInput.widget = { name: 'ckpt_name' }
      const interiorWidget = interiorNode.addWidget(
        'combo',
        'ckpt_name',
        'missing.safetensors',
        () => {},
        { values: initialOptions },
      )
      subgraph.add(interiorNode)
      subgraph.inputNode.slots[0].connect(interiorNode.inputs[0], interiorNode)

      const host = createTestSubgraphNode(subgraph)
      rootGraph.add(host)

      const hostWidgetId = host.inputs[0].widgetId
      assert.exists(hostWidgetId, 'Expected a promoted host widgetId')

      const widgetValueStore = useWidgetValueStore()
      expect(widgetValueStore.getWidget(hostWidgetId)?.options).toEqual({
        values: initialOptions,
      })

      const defs: Record<string, ComfyNodeDef> = {
        CheckpointLoaderSimple: {
          name: 'CheckpointLoaderSimple',
          display_name: 'CheckpointLoaderSimple',
          category: 'loaders',
          python_module: 'nodes',
          description: '',
          input: {
            required: {
              ckpt_name: [refreshedOptions, {}],
            },
            optional: {},
          },
          output: [],
          output_name: [],
          output_tooltips: [],
          output_node: false,
          deprecated: false,
          experimental: false,
        },
      }
      Reflect.set(app, 'rootGraphInternal', rootGraph)
      vi.spyOn(app, 'fetchNodeDefs').mockResolvedValue({ ok: true, defs })
      vi.spyOn(app, 'registerNodeDef').mockResolvedValue(undefined)

      await app.reloadNodeDefs()

      expect(interiorWidget.options.values).toEqual(refreshedOptions)
      expect(widgetValueStore.getWidget(hostWidgetId)?.options.values).toEqual(
        refreshedOptions,
      )
      expect(mockExtensionService.invokeExtensionsAsync).toHaveBeenCalledWith(
        'refreshComboInNodes',
        defs,
      )
    })

    it('marks every open graph off the canvas, including the active workflow mid-switch, as awaiting the refreshed types', async () => {
      const workflowStore = useWorkflowStore()
      const onCanvas = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/on-canvas.json',
          modified: 0,
          size: 0,
        }),
      )
      const switching = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/switching.json',
          modified: 0,
          size: 0,
        }),
      )
      const onCanvasGraph = createTestRootGraph()
      const switchingGraph = new LGraph()
      onCanvas.adoptGraph(onCanvasGraph)
      switching.adoptGraph(switchingGraph)
      workflowStore.attachWorkflow(onCanvas, 0)
      workflowStore.attachWorkflow(switching, 1)
      workflowStore.activeWorkflow = switching
      Reflect.set(app, 'rootGraphInternal', onCanvasGraph)
      onTestFinished(() => {
        graphsAwaitingNodeTypes.delete(switchingGraph)
        graphsAwaitingNodeTypes.delete(onCanvasGraph)
      })
      vi.spyOn(app, 'fetchNodeDefs').mockResolvedValue({ ok: true, defs: {} })

      await expect(app.reloadNodeDefs()).resolves.toBe(true)

      expect({
        switching: graphsAwaitingNodeTypes.has(switchingGraph),
        onCanvas: graphsAwaitingNodeTypes.has(onCanvasGraph),
      }).toEqual({ switching: true, onCanvas: false })
    })

    it('fetches the definitions, or the status of an HTTP error answer that getNodeDefs reads as none', async () => {
      const refusal = () =>
        Response.json(
          { code: 'unauthorized', message: 'invalid auth token' },
          { status: 401 },
        )
      vi.spyOn(api, 'fetchApi')
        .mockResolvedValueOnce(Response.json({ Server: { name: 'Server' } }))
        .mockResolvedValueOnce(refusal())
        .mockResolvedValueOnce(refusal())

      await expect(app.fetchNodeDefs()).resolves.toEqual({
        ok: true,
        defs: { Server: expect.objectContaining({ name: 'Server' }) },
      })
      await expect(app.fetchNodeDefs()).resolves.toEqual({
        ok: false,
        status: 401,
      })
      await expect(app.getNodeDefs()).resolves.toEqual({})
    })

    it('refuses a refused /object_info read when no definitions are owed, instead of reading the refusal as none', async () => {
      Reflect.set(app, 'rootGraphInternal', createTestRootGraph())
      const registerNodeDef = vi
        .spyOn(app, 'registerNodeDef')
        .mockResolvedValue(undefined)
      vi.spyOn(api, 'fetchApi').mockResolvedValue(
        Response.json({ code: 'unavailable' }, { status: 502 }),
      )

      await expect(app.reloadNodeDefs()).resolves.toBe(false)

      expect(registerNodeDef).not.toHaveBeenCalled()
      expect(useExtensionStore().takeOwedNodeDefHooks()).toBe(false)
    })

    it('registers the definitions it is given without fetching them', async () => {
      const defs: Record<string, ComfyNodeDef> = {
        Custom: fromPartial<ComfyNodeDef>({ name: 'Custom' }),
      }
      Reflect.set(app, 'rootGraphInternal', createTestRootGraph())
      const fetchNodeDefs = vi.spyOn(app, 'fetchNodeDefs')
      const registerNodeDef = vi
        .spyOn(app, 'registerNodeDef')
        .mockResolvedValue(undefined)

      await app.reloadNodeDefs(defs)

      expect(fetchNodeDefs).not.toHaveBeenCalled()
      expect(registerNodeDef).toHaveBeenCalledWith('Custom', defs.Custom)
    })

    it('gives the next fetched definitions to addCustomNodeDefs once when late extensions are owed them, and registers what they add', async () => {
      const custom = fromPartial<ComfyNodeDef>({ name: 'Custom' })
      Reflect.set(app, 'rootGraphInternal', createTestRootGraph())
      vi.spyOn(api, 'fetchApi').mockImplementation(async () =>
        Response.json({ Server: { name: 'Server' } }),
      )
      const registerNodeDef = vi
        .spyOn(app, 'registerNodeDef')
        .mockResolvedValue(undefined)
      mockExtensionService.invokeExtensionsAsync.mockImplementation(
        async (method: string, defs: Record<string, ComfyNodeDef>) => {
          if (method === 'addCustomNodeDefs') defs.Custom = custom
        },
      )
      useExtensionStore().oweNodeDefHooks()

      await app.reloadNodeDefs()
      await app.reloadNodeDefs()

      expect(registerNodeDef).toHaveBeenCalledWith('Custom', custom)
      expect(
        mockExtensionService.invokeExtensionsAsync.mock.calls.filter(
          ([method]) => method === 'addCustomNodeDefs',
        ),
      ).toHaveLength(1)
    })

    it('keeps the definitions owed to addCustomNodeDefs through a refused refresh and gives them the next successful ones', async () => {
      Reflect.set(app, 'rootGraphInternal', createTestRootGraph())
      vi.spyOn(app, 'registerNodeDef').mockResolvedValue(undefined)
      vi.spyOn(api, 'fetchApi')
        .mockResolvedValueOnce(
          Response.json({ code: 'unavailable' }, { status: 502 }),
        )
        .mockResolvedValueOnce(Response.json({ Server: { name: 'Server' } }))
      useExtensionStore().oweNodeDefHooks()

      await app.reloadNodeDefs()
      await app.reloadNodeDefs()

      expect(
        mockExtensionService.invokeExtensionsAsync.mock.calls.filter(
          ([method]) => method === 'addCustomNodeDefs',
        ),
      ).toEqual([
        [
          'addCustomNodeDefs',
          { Server: expect.objectContaining({ name: 'Server' }) },
        ],
      ])
      expect(useExtensionStore().takeOwedNodeDefHooks()).toBe(false)
    })

    it('refuses each refused refresh while definitions are owed, reports it, keeps them owed, and registers nothing', async () => {
      Reflect.set(app, 'rootGraphInternal', createTestRootGraph())
      const registerNodeDef = vi
        .spyOn(app, 'registerNodeDef')
        .mockResolvedValue(undefined)
      vi.spyOn(api, 'fetchApi')
        .mockResolvedValueOnce(
          Response.json({ code: 'unavailable' }, { status: 502 }),
        )
        .mockResolvedValueOnce(
          Response.json({ code: 'unauthorized' }, { status: 401 }),
        )
        .mockResolvedValueOnce(Response.json({ Server: { name: 'Server' } }))
      useExtensionStore().oweNodeDefHooks()

      await expect(app.reloadNodeDefs()).resolves.toBe(false)
      await expect(app.reloadNodeDefs()).resolves.toBe(false)
      expect(registerNodeDef).not.toHaveBeenCalled()
      expect(
        vi
          .mocked(reportError)
          .mock.calls.map(([error, options]) => [
            String(error),
            options.errorType,
          ]),
      ).toEqual([
        ['Error: GET /object_info answered 502', 'late_extension_failed'],
        ['Error: GET /object_info answered 401', 'late_extension_failed'],
      ])
      await expect(app.reloadNodeDefs()).resolves.toBe(true)

      expect(
        mockExtensionService.invokeExtensionsAsync.mock.calls.filter(
          ([method]) => method === 'addCustomNodeDefs',
        ),
      ).toEqual([
        [
          'addCustomNodeDefs',
          { Server: expect.objectContaining({ name: 'Server' }) },
        ],
      ])
    })
  })

  describe('refreshMissingModels', () => {
    it('delegates to the app-independent missing model refresh pipeline', async () => {
      const result = {
        missingModels: [],
        confirmedCandidates: [],
      }
      vi.spyOn(app, 'reloadNodeDefs').mockResolvedValue(true)
      mockRefreshMissingModelPipeline.mockResolvedValue(result)

      await expect(app.refreshMissingModels({ silent: false })).resolves.toBe(
        result,
      )

      expect(mockRefreshMissingModelPipeline).toHaveBeenCalledWith({
        resolveGraph: expect.any(Function),
        reloadNodeDefs: expect.any(Function),
        missingModelStore: useMissingModelStore(),
        silent: false,
      })

      await mockRefreshMissingModelPipeline.mock.calls[0][0].reloadNodeDefs()
      expect(app.reloadNodeDefs).toHaveBeenCalled()
    })

    it('omits the node definition reload when reloadDefs is false', async () => {
      vi.spyOn(app, 'reloadNodeDefs').mockResolvedValue(true)
      mockRefreshMissingModelPipeline.mockResolvedValue({
        missingModels: [],
        confirmedCandidates: [],
      })

      await app.refreshMissingModels({ reloadDefs: false })

      expect(mockRefreshMissingModelPipeline).toHaveBeenCalledWith({
        resolveGraph: expect.any(Function),
        reloadNodeDefs: undefined,
        missingModelStore: useMissingModelStore(),
        silent: true,
      })
      expect(app.reloadNodeDefs).not.toHaveBeenCalled()
    })
  })

  describe('handleFileList', () => {
    it('should create image nodes for each file in the list', async () => {
      const mockNode1 = createMockNode({ id: 1 })
      const mockNode2 = createMockNode({ id: 2 })
      const mockBatchNode = createMockNode({ id: 3, type: 'BatchImagesNode' })

      vi.mocked(pasteImageNodes).mockResolvedValue([mockNode1, mockNode2])
      vi.mocked(createNode).mockResolvedValue(mockBatchNode)

      const file1 = createTestFile('test1.png', 'image/png')
      const file2 = createTestFile('test2.jpg', 'image/jpeg')
      const files = [file1, file2]

      await app.handleFileList(files)

      expect(pasteImageNodes).toHaveBeenCalledWith(mockCanvas, files, undefined)
      expect(createNode).toHaveBeenCalledWith(mockCanvas, 'BatchImagesNode')
      expect(mockCanvas.selectItems).toHaveBeenCalledWith([
        mockNode1,
        mockNode2,
        mockBatchNode,
      ])
      expect(mockNode1.connect).toHaveBeenCalledWith(0, mockBatchNode, 0)
      expect(mockNode2.connect).toHaveBeenCalledWith(0, mockBatchNode, 1)
    })

    it('tags only the dropped image nodes, not the batch node, with the drop source', async () => {
      vi.mocked(pasteImageNodes).mockResolvedValue([
        createMockNode({ id: 1 }),
        createMockNode({ id: 2 }),
      ])
      vi.mocked(createNode).mockResolvedValue(
        createMockNode({ id: 3, type: 'BatchImagesNode' }),
      )
      const files = [
        createTestFile('test1.png', 'image/png'),
        createTestFile('test2.png', 'image/png'),
      ]

      await app.handleFileList(files, 'file_drop')

      expect(pasteImageNodes).toHaveBeenCalledWith(
        mockCanvas,
        files,
        'file_drop',
      )
      expect(vi.mocked(createNode).mock.calls).toEqual([
        [mockCanvas, 'BatchImagesNode'],
      ])
    })

    it('should select single image node without batch node', async () => {
      const mockNode1 = createMockNode({ id: 1 })
      vi.mocked(pasteImageNodes).mockResolvedValue([mockNode1])

      const file = createTestFile('test.png', 'image/png')

      await app.handleFileList([file])

      expect(createNode).not.toHaveBeenCalled()
      expect(mockCanvas.selectItems).toHaveBeenCalledWith([mockNode1])
      expect(mockNode1.connect).not.toHaveBeenCalled()
    })

    it('should handle empty file list', async () => {
      await app.handleFileList([])

      expect(pasteImageNodes).not.toHaveBeenCalled()
      expect(createNode).not.toHaveBeenCalled()
    })

    it('should not process unsupported file types', async () => {
      const invalidFile = createTestFile('test.pdf', 'application/pdf')

      await app.handleFileList([invalidFile])

      expect(pasteImageNodes).not.toHaveBeenCalled()
      expect(createNode).not.toHaveBeenCalled()
    })
  })

  describe('handleAudioFileList', () => {
    it('should create audio nodes and select them', async () => {
      const mockNode1 = createMockNode({ id: 1, type: 'LoadAudio' })
      const mockNode2 = createMockNode({ id: 2, type: 'LoadAudio' })
      vi.mocked(pasteAudioNodes).mockResolvedValue([mockNode1, mockNode2])

      const file1 = createTestFile('test1.mp3', 'audio/mpeg')
      const file2 = createTestFile('test2.wav', 'audio/wav')

      await app.handleAudioFileList([file1, file2])

      expect(pasteAudioNodes).toHaveBeenCalledWith(
        mockCanvas,
        [file1, file2],
        undefined,
      )
      expect(mockCanvas.selectItems).toHaveBeenCalledWith([
        mockNode1,
        mockNode2,
      ])
    })

    it('should not select when no nodes created', async () => {
      vi.mocked(pasteAudioNodes).mockResolvedValue([])

      await app.handleAudioFileList([createTestFile('test.mp3', 'audio/mpeg')])

      expect(mockCanvas.selectItems).not.toHaveBeenCalled()
    })
  })

  describe('handleVideoFileList', () => {
    it('should create video nodes and select them', async () => {
      const mockNode1 = createMockNode({ id: 1, type: 'LoadVideo' })
      const mockNode2 = createMockNode({ id: 2, type: 'LoadVideo' })
      vi.mocked(pasteVideoNodes).mockResolvedValue([mockNode1, mockNode2])

      const file1 = createTestFile('test1.mp4', 'video/mp4')
      const file2 = createTestFile('test2.webm', 'video/webm')

      await app.handleVideoFileList([file1, file2])

      expect(pasteVideoNodes).toHaveBeenCalledWith(
        mockCanvas,
        [file1, file2],
        undefined,
      )
      expect(mockCanvas.selectItems).toHaveBeenCalledWith([
        mockNode1,
        mockNode2,
      ])
    })

    it('should not select when no nodes created', async () => {
      vi.mocked(pasteVideoNodes).mockResolvedValue([])

      await app.handleVideoFileList([createTestFile('test.mp4', 'video/mp4')])

      expect(mockCanvas.selectItems).not.toHaveBeenCalled()
    })
  })

  describe('positionBatchNodes', () => {
    it('should position batch node to the right of first node', () => {
      const mockNode1 = createMockNode({
        pos: [100, 200],
        getBounding: vi.fn(() => new Float64Array([100, 200, 300, 400])),
      })
      const mockBatchNode = createMockNode({ pos: [0, 0] })

      app.positionBatchNodes([mockNode1], mockBatchNode)

      expect(mockBatchNode.pos).toEqual([500, 230])
    })

    it('should stack multiple image nodes vertically', () => {
      const mockNode1 = createMockNode({
        pos: [100, 200],
        type: 'LoadImage',
        getBounding: vi.fn(() => new Float64Array([100, 200, 300, 400])),
      })
      const mockNode2 = createMockNode({ pos: [0, 0], type: 'LoadImage' })
      const mockNode3 = createMockNode({ pos: [0, 0], type: 'LoadImage' })
      const mockBatchNode = createMockNode({ pos: [0, 0] })

      app.positionBatchNodes([mockNode1, mockNode2, mockNode3], mockBatchNode)

      expect(mockNode1.pos).toEqual([100, 200])
      expect(mockNode2.pos).toEqual([100, 594])
      expect(mockNode3.pos).toEqual([100, 963])
    })

    it('should call graph change once for all nodes', () => {
      const mockNode1 = createMockNode({
        getBounding: vi.fn(() => new Float64Array([100, 200, 300, 400])),
      })
      const mockBatchNode = createMockNode()

      app.positionBatchNodes([mockNode1], mockBatchNode)

      expect(mockCanvas.graph?.change).toHaveBeenCalledTimes(1)
    })
  })

  describe('handleFile', () => {
    it('should handle image files by creating LoadImage node', async () => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({})

      const mockNode = createMockNode()
      vi.mocked(createNode).mockResolvedValue(mockNode)

      const imageFile = createTestFile('test.png', 'image/png')

      await app.handleFile(imageFile)

      expect(createNode).toHaveBeenCalledWith(
        mockCanvas,
        'LoadImage',
        undefined,
      )
      expect(pasteImageNode).toHaveBeenCalledWith(
        mockCanvas,
        expect.any(DataTransferItemList),
        mockNode,
      )
    })

    it('tags the Load node from a dropped plain image with the file_drop source', async () => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({})
      vi.mocked(createNode).mockResolvedValue(createMockNode())

      await app.handleFile(
        createTestFile('plain.png', 'image/png'),
        'file_drop',
      )

      expect(createNode).toHaveBeenCalledWith(
        mockCanvas,
        'LoadImage',
        'file_drop',
      )
    })

    it('should handle audio files by creating LoadAudio node', async () => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({})

      const mockNode = createMockNode({ type: 'LoadAudio' })
      vi.mocked(createNode).mockResolvedValue(mockNode)

      const audioFile = createTestFile('test.mp3', 'audio/mpeg')

      await app.handleFile(audioFile)

      expect(createNode).toHaveBeenCalledWith(
        mockCanvas,
        'LoadAudio',
        undefined,
      )
      expect(pasteAudioNode).toHaveBeenCalledWith(
        mockCanvas,
        expect.any(DataTransferItemList),
        mockNode,
      )
    })

    it('should handle video files by creating LoadVideo node', async () => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({})

      const mockNode = createMockNode({ type: 'LoadVideo' })
      vi.mocked(createNode).mockResolvedValue(mockNode)

      const videoFile = createTestFile('test.mp4', 'video/mp4')

      await app.handleFile(videoFile)

      expect(createNode).toHaveBeenCalledWith(
        mockCanvas,
        'LoadVideo',
        undefined,
      )
      expect(pasteVideoNode).toHaveBeenCalledWith(
        mockCanvas,
        expect.any(DataTransferItemList),
        mockNode,
      )
    })

    it('tags a mesh node dropped with Alt held as file_drop_alt', async () => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue(undefined)
      vi.mocked(Load3dUtils.uploadFile).mockResolvedValue('3d/model.glb')
      vi.mocked(createNode).mockResolvedValue(
        createMockNode({ type: 'Load3DAdvanced' }),
      )

      await app.handleFile(createTestFile('model.glb', ''), 'file_drop', {
        altHeld: true,
      })

      expect(createNode).toHaveBeenCalledWith(
        mockCanvas,
        'Load3DAdvanced',
        'file_drop_alt',
      )
    })

    it('should handle mesh model files by uploading and creating Load3DAdvanced node', async () => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue(undefined)
      vi.mocked(Load3dUtils.uploadFile).mockResolvedValue('3d/model.glb')

      const modelWidget = {
        name: 'model_file',
        value: 'existing.glb',
        options: { values: ['existing.glb'] },
      }
      const mockNode = createMockNode({
        type: 'Load3DAdvanced',
        widgets: [modelWidget],
      })
      vi.mocked(createNode).mockResolvedValue(mockNode)

      const meshFile = createTestFile('model.glb', '')

      await app.handleFile(meshFile)

      expect(Load3dUtils.uploadFile).toHaveBeenCalledWith(meshFile, '3d')
      expect(createNode).toHaveBeenCalledWith(
        mockCanvas,
        'Load3DAdvanced',
        undefined,
      )
      expect(modelWidget.value).toBe('3d/model.glb')
      expect(modelWidget.options.values).toContain('3d/model.glb')
    })

    it('should load embedded workflow from mesh files instead of creating Load3DAdvanced node', async () => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
        workflow: createWorkflowGraphData(),
      })
      const loadGraphData = vi
        .spyOn(app, 'loadGraphData')
        .mockResolvedValue(true)

      const meshFile = createTestFile('model.glb', 'model/gltf-binary')

      await app.handleFile(meshFile)

      expect(loadGraphData).toHaveBeenCalled()
      expect(Load3dUtils.uploadFile).not.toHaveBeenCalled()
      expect(createNode).not.toHaveBeenCalled()
    })

    it.for([
      { name: 'workflow.json', type: 'application/json', fileKind: 'json' },
      { name: 'workflow.json', type: '', fileKind: 'json' },
      { name: 'ComfyUI_00001_.png', type: 'image/png', fileKind: 'image' },
      { name: 'clip.mp4', type: 'video/mp4', fileKind: 'video' },
      { name: 'song.flac', type: 'audio/flac', fileKind: 'audio' },
      { name: 'model.glb', type: 'model/gltf-binary', fileKind: 'other' },
    ])(
      'tags a dropped $name ($type) workflow open as $fileKind',
      async ({ name, type, fileKind }) => {
        vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
          workflow: createWorkflowGraphData(),
        })
        const loadGraphData = vi
          .spyOn(app, 'loadGraphData')
          .mockResolvedValue(true)

        await app.handleFile(createTestFile(name, type), 'file_drop', {
          altHeld: true,
        })

        expect(loadGraphData).toHaveBeenCalledWith(
          expect.anything(),
          true,
          true,
          expect.any(String),
          expect.objectContaining({
            openSource: 'file_drop',
            fileDrop: { fileKind, altHeld: true },
          }),
        )
      },
    )

    it('adds no drop detail when the workflow did not come from a drop', async () => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
        workflow: createWorkflowGraphData(),
      })
      const loadGraphData = vi
        .spyOn(app, 'loadGraphData')
        .mockResolvedValue(true)

      await app.handleFile(
        createTestFile('workflow.json', 'application/json'),
        'file_button',
      )

      const options = loadGraphData.mock.calls[0]?.[4]
      expect(options).toMatchObject({ openSource: 'file_button' })
      expect(options).not.toHaveProperty('fileDrop')
    })

    it('should alert the user when loading an embedded API prompt fails', async () => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
        prompt: { '1': { class_type: 'KSampler', inputs: {} } },
        parameters: 'a photo of a cat\nSteps: 20',
      })
      const loadApiJson = vi
        .spyOn(app, 'loadApiJson')
        .mockRejectedValue(new Error('build failed'))

      const imageFile = createTestFile('api.png', 'image/png')

      await expect(app.handleFile(imageFile)).resolves.toBeUndefined()

      expect(loadApiJson).toHaveBeenCalled()
      expect(useToast().warning).toHaveBeenCalledTimes(1)
      expect(mockImportA1111).not.toHaveBeenCalled()
      expect(createNode).not.toHaveBeenCalled()
    })

    it('should not create Load3DAdvanced node when mesh upload fails', async () => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue(undefined)
      vi.mocked(Load3dUtils.uploadFile).mockResolvedValue(undefined)

      const meshFile = createTestFile('model.obj', '')

      await app.handleFile(meshFile)

      expect(Load3dUtils.uploadFile).toHaveBeenCalledWith(meshFile, '3d')
      expect(createNode).not.toHaveBeenCalled()
    })

    it('should report each created Load3DAdvanced node via onNodeCreated', async () => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue(undefined)
      vi.mocked(Load3dUtils.uploadFile)
        .mockResolvedValueOnce('3d/a.glb')
        .mockResolvedValueOnce('3d/b.glb')

      const modelWidgetA = { name: 'model_file', value: '', options: {} }
      const modelWidgetB = { name: 'model_file', value: '', options: {} }
      const nodeA = createMockNode({
        id: 1,
        type: 'Load3DAdvanced',
        widgets: [modelWidgetA],
      })
      const nodeB = createMockNode({
        id: 2,
        type: 'Load3DAdvanced',
        widgets: [modelWidgetB],
      })
      vi.mocked(createNode)
        .mockResolvedValueOnce(nodeA)
        .mockResolvedValueOnce(nodeB)

      const onNodeCreated = vi.fn()
      await app.handleFile(createTestFile('a.glb', ''), 'file_drop', {
        onNodeCreated,
      })
      await app.handleFile(createTestFile('b.glb', ''), 'file_drop', {
        onNodeCreated,
      })

      expect(onNodeCreated).toHaveBeenNthCalledWith(1, nodeA)
      expect(onNodeCreated).toHaveBeenNthCalledWith(2, nodeB)
    })

    it('should not report a node via onNodeCreated when mesh upload fails', async () => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue(undefined)
      vi.mocked(Load3dUtils.uploadFile).mockResolvedValue(undefined)

      const onNodeCreated = vi.fn()
      await app.handleFile(createTestFile('a.glb', ''), 'file_drop', {
        onNodeCreated,
      })

      expect(onNodeCreated).not.toHaveBeenCalled()
    })

    it('positionNodes spreads stacked nodes so multi-mesh drops do not overlap', () => {
      const nodes = [
        createMockNode({
          id: 1,
          pos: [100, 200],
          getBounding: vi.fn(() => new Float64Array([100, 200, 200, 100])),
        }),
        createMockNode({ id: 2, pos: [100, 200] }),
        createMockNode({ id: 3, pos: [100, 200] }),
      ]

      app.positionNodes(nodes)

      expect(nodes[0].pos).toEqual([100, 200])
      expect(nodes[1].pos).toEqual([100, 400])
      expect(nodes[2].pos).toEqual([100, 575])
    })

    it('should handle image files with non-workflow metadata by creating LoadImage node', async () => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
        Software: 'gnome-screenshot',
      })

      const mockNode = createMockNode()
      vi.mocked(createNode).mockResolvedValue(mockNode)

      const imageFile = createTestFile('screenshot.png', 'image/png')

      await app.handleFile(imageFile)

      expect(createNode).toHaveBeenCalledWith(
        mockCanvas,
        'LoadImage',
        undefined,
      )
      expect(pasteImageNode).toHaveBeenCalledWith(
        mockCanvas,
        expect.any(DataTransferItemList),
        mockNode,
      )
    })

    it.for([
      ['an invalid structure', '[]'],
      ['invalid JSON', '{invalid'],
    ])('shows one error for %s', async ([, workflow]) => {
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({ workflow })

      await app.handleFile(createTestFile('broken.json', 'application/json'))

      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'warning',
          title: 'Unable to find workflow in broken.json',
        }),
      ])
    })

    it.for([
      {
        description: undefined,
        fileName: 'a1111.png',
        loadsGraph: false,
        outcome: 'core-nodes-unavailable' as const,
        title: t('toastMessages.a1111CoreNodesUnavailable'),
      },
      {
        description: undefined,
        fileName: 'parameters.png',
        loadsGraph: false,
        outcome: 'not-a1111' as const,
        title: t('toastMessages.fileLoadError', { fileName: 'parameters.png' }),
      },
      {
        description: t('toastMessages.a1111EmbeddingsUnavailable'),
        fileName: 'a1111.png',
        loadsGraph: true,
        outcome: 'imported-without-embeddings' as const,
        title: t('g.warning'),
      },
    ])('maps $outcome to its message', async (testCase) => {
      const graph = new LGraph()
      const parameters = 'positive\nNegative prompt: negative\nSteps: 20'
      Reflect.set(app, 'rootGraphInternal', graph)
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({ parameters })
      mockImportA1111.mockResolvedValue(testCase.outcome)

      await app.handleFile(createTestFile(testCase.fileName, 'image/png'))

      expect(mockImportA1111).toHaveBeenCalledWith(
        graph,
        parameters,
        expect.any(Function),
      )
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          description: testCase.description,
          kind: 'warning',
          title: testCase.title,
        }),
      ])
      expect(mockWorkflowService.afterLoadNewGraph).toHaveBeenCalledTimes(
        testCase.loadsGraph ? 1 : 0,
      )
    })

    it('awaits persistence and orders its clear callback before setGraph', async () => {
      const graph = new LGraph()
      const parameters = 'positive\nNegative prompt: negative\nSteps: 20'
      Reflect.set(app, 'rootGraphInternal', graph)
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({ parameters })
      mockImportA1111.mockImplementation(
        async (_graph, _parameters, beforeGraphClear) => {
          await beforeGraphClear?.()
          return 'imported'
        },
      )
      let resolveAfterLoad: (() => void) | undefined
      const afterLoad = new Promise<void>((resolve) => {
        resolveAfterLoad = resolve
      })
      mockWorkflowService.afterLoadNewGraph.mockReturnValue(afterLoad)

      let settled = false
      const handleFile = app
        .handleFile(createTestFile('a1111.png', 'image/png'))
        .then(() => {
          settled = true
        })
      await vi.waitFor(() =>
        expect(mockWorkflowService.afterLoadNewGraph).toHaveBeenCalled(),
      )

      expect(mockCanvas.setGraph).toHaveBeenCalledWith(graph)
      expect(mockWorkflowService.beforeLoadNewGraph).toHaveBeenCalledOnce()
      expect(mockWorkflowService.beforeLoadNewGraph).toHaveBeenCalledWith(false)
      expect(
        mockWorkflowService.beforeLoadNewGraph.mock.invocationCallOrder[0],
      ).toBeLessThan(vi.mocked(mockCanvas.setGraph).mock.invocationCallOrder[0])
      expect(
        mockExtensionService.invokeExtensionsAsync.mock.calls.map(
          ([hook]) => hook,
        ),
      ).toEqual(['beforeLoadGraph', 'afterConfigureGraph'])
      expect(settled).toBe(false)

      resolveAfterLoad?.()
      await handleFile
      expect(
        mockExtensionService.invokeExtensionsAsync.mock.calls.map(
          ([hook]) => hook,
        ),
      ).toEqual(['beforeLoadGraph', 'afterConfigureGraph', 'afterLoadGraph'])
      expect(settled).toBe(true)
    })
  })

  describe('drop handler', () => {
    function createDropEvent({ altKey }: { altKey: boolean }): DragEvent {
      return Object.assign(new DragEvent('drop'), { altKey })
    }

    function addScopedDropHandler() {
      const workflowStore = useWorkflowStore()
      vi.mocked(workflowStore.isActive).mockImplementation(
        (workflow) => workflowStore.activeWorkflow?.path === workflow.path,
      )
      const scope = effectScope()
      scope.run(() => app['addDropHandler']())
      onTestFinished(() => scope.stop())
    }

    it('keeps the current missing-node refusal after an Alt-drop adds media', async () => {
      app.canvas = fromPartial<LGraphCanvas>({
        ...createMockCanvas(),
        graph_mouse: [0, 0],
        adjustMouseEvent: vi.fn(),
      })
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const rootGraphId = toRootGraphId(graph.id)
      await useRealWorkflowService()
      useWorkflowStore().activeWorkflow = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/current.json',
          modified: 0,
          size: 0,
        }),
      )
      vi.mocked(extractFilesFromDragEvent).mockResolvedValue([
        createTestFile('photo.png', 'image/png'),
      ])
      vi.spyOn(app, 'handleFileList').mockResolvedValue()
      const missingNodes = useMissingNodesErrorStore()
      missingNodes.setMissingNodeTypes(rootGraphId, ['MissingNode'])
      const errors = useExecutionErrorStore()
      errors.recordPromptError(rootGraphId, {
        type: 'missing_node_type',
        message: 'MissingNode is unavailable',
        details: '',
      })
      addScopedDropHandler()

      document.dispatchEvent(createDropEvent({ altKey: true }))

      await vi.waitFor(() => expect(markAltDropUsed).toHaveBeenCalledOnce())
      expect(errors.promptErrorFor(rootGraphId)?.type).toBe('missing_node_type')
      expect(missingNodes.missingNodesErrorFor(rootGraphId)?.nodeTypes).toEqual(
        ['MissingNode'],
      )
    })

    it('syncs the drop position and waits for the replacement workflow before restoring warnings', async () => {
      const graphMouse: [number, number] = [-999, -999]
      const adjustMouseEvent = vi.fn((e: DragEvent) => {
        ;(e as DragEvent & { canvasX: number; canvasY: number }).canvasX = 123
        ;(e as DragEvent & { canvasX: number; canvasY: number }).canvasY = 456
      })
      app.canvas = fromPartial<LGraphCanvas>({
        ...createMockCanvas(),
        graph_mouse: graphMouse,
        adjustMouseEvent,
      })

      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const outgoingWorkflow = new ComfyWorkflow({
        path: 'workflows/outgoing.json',
        modified: 0,
        size: 0,
      })
      outgoingWorkflow.pendingWarnings = {
        missingNodeTypes: ['OutgoingMissingNode'],
      }
      useWorkflowStore().activeWorkflow = markLoaded(outgoingWorkflow)
      const realWorkflowStore = useWorkflowStore()
      realWorkflowStore.activeWorkflow = markLoaded(outgoingWorkflow)
      const missingNodesStore = useMissingNodesErrorStore()
      const outgoingRootGraphId = toRootGraphId(graph.id)
      missingNodesStore.setMissingNodeTypes(outgoingRootGraphId, [
        'OutgoingMissingNode',
      ])
      await useRealWorkflowService()

      const nodeType = 'test/UninstalledDroppedApiNode'
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
        prompt: {
          '1': {
            class_type: nodeType,
            inputs: {},
          },
        },
      })
      vi.mocked(extractFilesFromDragEvent).mockResolvedValue([
        createTestFile('workflow.json', 'application/json'),
      ])

      let releaseOpenWorkflow: () => void = () => {}
      const openWorkflowGate = new Promise<void>((resolve) => {
        releaseOpenWorkflow = resolve
      })
      vi.mocked(useWorkflowStore().openWorkflow).mockImplementation(
        async (workflow: ComfyWorkflow) => {
          await openWorkflowGate
          useWorkflowStore().activeWorkflow = markLoaded(workflow)
          realWorkflowStore.activeWorkflow = markLoaded(workflow)
          return markLoaded(workflow)
        },
      )

      try {
        addScopedDropHandler()

        document.dispatchEvent(new DragEvent('drop'))
        await vi.waitFor(() => {
          expect(useWorkflowStore().openWorkflow).toHaveBeenCalledOnce()
        })

        expect(adjustMouseEvent).toHaveBeenCalledTimes(1)
        expect(graphMouse).toEqual([123, 456])
        expect(
          missingNodesStore.missingNodesErrorFor(outgoingRootGraphId),
        ).toBeNull()

        releaseOpenWorkflow()
        await vi.waitFor(() => {
          expect(useWorkflowStore().activeWorkflow).not.toBe(outgoingWorkflow)
        })
        await vi.waitFor(() => {
          expect(
            missingNodesStore.missingNodesErrorFor(rootGraphIdOf(app))
              ?.nodeTypes,
          ).toEqual([expect.objectContaining({ type: nodeType, nodeId: '1' })])
        })
      } finally {
        releaseOpenWorkflow()
      }
    })

    it('tells the warnings a dropped workflow was brought in', async () => {
      app.canvas = fromPartial<LGraphCanvas>({
        ...createMockCanvas(),
        graph_mouse: [0, 0],
        adjustMouseEvent: vi.fn(),
      })
      Reflect.set(app, 'rootGraphInternal', new LGraph())
      await useRealWorkflowService()
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
        prompt: { '1': { class_type: 'test/DroppedNode', inputs: {} } },
      })
      vi.mocked(extractFilesFromDragEvent).mockResolvedValue([
        createTestFile('workflow.json', 'application/json'),
      ])
      vi.mocked(useWorkflowStore().openWorkflow).mockImplementation(
        async (workflow: ComfyWorkflow) => {
          useWorkflowStore().activeWorkflow = markLoaded(workflow)
          return markLoaded(workflow)
        },
      )
      addScopedDropHandler()

      document.dispatchEvent(new DragEvent('drop'))

      await vi.waitFor(() => {
        expect(mockWorkflowService.showPendingWarnings).toHaveBeenCalledWith(
          undefined,
          { opening: 'brought_in' },
        )
      })
    })

    it.for([
      { altKey: false, loads: 'the embedded workflow' },
      { altKey: true, loads: 'the media into a Load node' },
    ])(
      'opens $loads when a ComfyUI output is dropped with altKey=$altKey',
      async ({ altKey }) => {
        app.canvas = fromPartial<LGraphCanvas>({
          ...createMockCanvas(),
          graph_mouse: [0, 0],
          adjustMouseEvent: vi.fn(),
        })
        const file = createTestFile('ComfyUI_00001_.png', 'image/png')
        vi.mocked(extractFilesFromDragEvent).mockResolvedValue([file])
        const handleFile = vi.spyOn(app, 'handleFile').mockResolvedValue()
        const handleFileList = vi
          .spyOn(app, 'handleFileList')
          .mockResolvedValue()
        addScopedDropHandler()

        document.dispatchEvent(createDropEvent({ altKey }))

        if (altKey) {
          await vi.waitFor(() => {
            expect(handleFileList).toHaveBeenCalledWith([file], 'file_drop_alt')
          })
          expect(handleFile).not.toHaveBeenCalled()
        } else {
          await vi.waitFor(() => {
            expect(handleFile).toHaveBeenCalledWith(
              file,
              'file_drop',
              expect.anything(),
            )
          })
          expect(handleFileList).not.toHaveBeenCalled()
        }
      },
    )

    it('still opens a dropped workflow JSON while Alt is held', async () => {
      app.canvas = fromPartial<LGraphCanvas>({
        ...createMockCanvas(),
        graph_mouse: [0, 0],
        adjustMouseEvent: vi.fn(),
      })
      const file = createTestFile('workflow.json', 'application/json')
      vi.mocked(extractFilesFromDragEvent).mockResolvedValue([file])
      const handleFile = vi.spyOn(app, 'handleFile').mockResolvedValue()
      const handleFileList = vi.spyOn(app, 'handleFileList').mockResolvedValue()
      addScopedDropHandler()

      document.dispatchEvent(createDropEvent({ altKey: true }))

      await vi.waitFor(() => {
        expect(handleFile).toHaveBeenCalledWith(
          file,
          'file_drop',
          expect.anything(),
        )
      })
      expect(handleFileList).not.toHaveBeenCalled()
    })

    it('loads a dropped workflow before adding Alt-dropped media to it', async () => {
      app.canvas = fromPartial<LGraphCanvas>({
        ...createMockCanvas(),
        graph_mouse: [0, 0],
        adjustMouseEvent: vi.fn(),
      })
      const workflowFile = createTestFile('workflow.json', 'application/json')
      const imageFile = createTestFile('plain.png', 'image/png')
      vi.mocked(extractFilesFromDragEvent).mockResolvedValue([
        imageFile,
        workflowFile,
      ])
      const calls: string[] = []
      vi.spyOn(app, 'handleFile').mockImplementation(async (file) => {
        calls.push(`file:${file.name}`)
      })
      vi.spyOn(app, 'handleFileList').mockImplementation(async (list) => {
        calls.push(`media:${list.map((f) => f.name).join(',')}`)
      })
      addScopedDropHandler()

      document.dispatchEvent(createDropEvent({ altKey: true }))

      await vi.waitFor(() => {
        expect(calls).toEqual(['file:workflow.json', 'media:plain.png'])
      })
    })

    describe('Alt-drop hint', () => {
      function openWorkflowFromDrop() {
        return vi
          .spyOn(app, 'handleFile')
          .mockImplementation(async (_file, _source, options) => {
            const collect = Object.getOwnPropertySymbols(options ?? {})
              .map((key) => Reflect.get(options ?? {}, key))
              .find((value) => typeof value === 'function')
            const workflow = markLoaded(
              new ComfyWorkflow({
                path: 'workflows/ComfyUI_00001_.json',
                modified: 0,
                size: 0,
              }),
            )
            useWorkflowStore().activeWorkflow = workflow
            collect?.(workflow)
          })
      }

      beforeEach(() => {
        app.canvas = fromPartial<LGraphCanvas>({
          ...createMockCanvas(),
          graph_mouse: [0, 0],
          adjustMouseEvent: vi.fn(),
        })
        vi.spyOn(app, 'handleFileList').mockResolvedValue()
        addScopedDropHandler()
      })

      it('hints at Alt after a dropped image opens its workflow', async () => {
        vi.mocked(extractFilesFromDragEvent).mockResolvedValue([
          createTestFile('ComfyUI_00001_.png', 'image/png'),
        ])
        const handleFile = openWorkflowFromDrop()

        document.dispatchEvent(createDropEvent({ altKey: false }))

        await vi.waitFor(() => expect(showAltDropHint).toHaveBeenCalledOnce())
        expect(handleFile).toHaveBeenCalledOnce()
        expect(markAltDropUsed).not.toHaveBeenCalled()
      })

      it('does not hint when a dropped workflow JSON opens', async () => {
        vi.mocked(extractFilesFromDragEvent).mockResolvedValue([
          createTestFile('workflow.json', 'application/json'),
        ])
        const handleFile = openWorkflowFromDrop()

        document.dispatchEvent(createDropEvent({ altKey: false }))

        await vi.waitFor(() => expect(handleFile).toHaveBeenCalledOnce())
        await vi.waitFor(() =>
          expect(mockWorkflowService.showPendingWarnings).toHaveBeenCalled(),
        )
        expect(showAltDropHint).not.toHaveBeenCalled()
      })

      it('does not hint when a plain image becomes a Load node', async () => {
        vi.mocked(extractFilesFromDragEvent).mockResolvedValue([
          createTestFile('photo.png', 'image/png'),
        ])
        const handleFile = vi.spyOn(app, 'handleFile').mockResolvedValue()

        document.dispatchEvent(createDropEvent({ altKey: false }))

        await vi.waitFor(() => expect(handleFile).toHaveBeenCalledOnce())
        expect(showAltDropHint).not.toHaveBeenCalled()
      })

      it('passes the Alt state of the drop to the file handler', async () => {
        vi.mocked(extractFilesFromDragEvent).mockResolvedValue([
          createTestFile('workflow.json', 'application/json'),
        ])
        const handleFile = vi.spyOn(app, 'handleFile').mockResolvedValue()

        document.dispatchEvent(createDropEvent({ altKey: true }))

        await vi.waitFor(() => expect(handleFile).toHaveBeenCalledOnce())
        expect(handleFile).toHaveBeenCalledWith(
          expect.any(File),
          'file_drop',
          expect.objectContaining({ altHeld: true }),
        )
      })

      it('retires the hint once the user Alt-drops', async () => {
        vi.mocked(extractFilesFromDragEvent).mockResolvedValue([
          createTestFile('ComfyUI_00001_.png', 'image/png'),
        ])

        document.dispatchEvent(createDropEvent({ altKey: true }))

        await vi.waitFor(() => expect(markAltDropUsed).toHaveBeenCalledOnce())
        expect(showAltDropHint).not.toHaveBeenCalled()
      })
    })

    it('claims but ignores a drop while the canvas is select-only', async () => {
      app.canvas = fromPartial<LGraphCanvas>({
        ...createMockCanvas(),
        graph_mouse: [0, 0],
        adjustMouseEvent: vi.fn(),
      })
      vi.spyOn(litegraphUtil, 'isSelectOnly').mockReturnValue(true)
      const onDragDrop = vi.fn()
      app.dragOverNode = fromPartial({ onDragDrop })
      addScopedDropHandler()

      const event = new DragEvent('drop')
      const preventDefault = vi.spyOn(event, 'preventDefault')
      document.dispatchEvent(event)
      await Promise.resolve()

      expect(preventDefault).toHaveBeenCalled()
      expect(app.dragOverNode).toBeNull()
      expect(onDragDrop).not.toHaveBeenCalled()
    })

    it.for([
      {
        drop: 'an asset card',
        mime: MIME_ASSET_INFO,
        alerts: [t('toastMessages.assetDropFailed')],
        errorTypes: ['asset_drop_load_failure'],
      },
      {
        drop: 'a plain link',
        mime: 'text/uri-list',
        alerts: [],
        errorTypes: [],
      },
    ])(
      'surfaces a drop that yields no file only for $drop',
      async ({ mime, alerts, errorTypes }) => {
        app.canvas = fromPartial<LGraphCanvas>({
          ...createMockCanvas(),
          graph_mouse: [0, 0],
          adjustMouseEvent: vi.fn(),
        })
        vi.mocked(reportError).mockImplementation(() => {})
        const noFiles = Promise.resolve<File[]>([])
        vi.mocked(extractFilesFromDragEvent).mockReturnValue(noFiles)
        addScopedDropHandler()

        const dataTransfer = new DataTransfer()
        dataTransfer.setData(mime, 'https://example.com/content')
        const event = new DragEvent('drop', { cancelable: true })
        Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
        document.dispatchEvent(event)

        await vi.waitFor(() => {
          expect(extractFilesFromDragEvent).toHaveBeenCalledWith(event)
        })
        await noFiles

        expect(
          vi.mocked(useToast().warning).mock.calls.map(([title]) => title),
        ).toEqual(alerts)
        expect(
          vi.mocked(reportError).mock.calls.map(([, opts]) => opts.errorType),
        ).toEqual(errorTypes)
      },
    )

    it.for([
      {
        when: 'the failed import already reported itself',
        reachLifecycle: true,
        failure: new Error('A1111 import failed'),
        expectedWarnings: 0,
      },
      {
        when: 'the reported import threw a primitive',
        reachLifecycle: true,
        failure: 'A1111 import failed',
        expectedWarnings: 0,
      },
      {
        when: 'the import failed before it reported anything',
        reachLifecycle: false,
        failure: new Error('A1111 import failed'),
        expectedWarnings: 1,
      },
    ])(
      'warns about a dropped file only when $when',
      async ({ reachLifecycle, failure, expectedWarnings }) => {
        app.canvas = fromPartial<LGraphCanvas>({
          ...createMockCanvas(),
          graph_mouse: [0, 0],
          adjustMouseEvent: vi.fn(),
        })
        const graph = new LGraph()
        Reflect.set(app, 'rootGraphInternal', graph)
        vi.mocked(extractFilesFromDragEvent).mockResolvedValue([
          createTestFile('a1111.png', 'image/png'),
        ])
        vi.mocked(getWorkflowDataFromFile).mockResolvedValue({
          parameters: 'positive\nNegative prompt: negative\nSteps: 20',
        })
        mockImportA1111.mockImplementation(
          async (_graph, _parameters, beforeGraphClear) => {
            if (reachLifecycle) await beforeGraphClear?.()
            throw failure
          },
        )
        const handleFile = app.handleFile.bind(app)
        let dropFinished = false
        vi.spyOn(app, 'handleFile').mockImplementation(async (...args) => {
          try {
            return await handleFile(...args)
          } finally {
            dropFinished = true
          }
        })
        addScopedDropHandler()

        document.dispatchEvent(new DragEvent('drop'))

        await vi.waitFor(() => {
          expect(mockImportA1111).toHaveBeenCalled()
        })
        const droppedFileWarnings = () =>
          vi
            .mocked(useToast().warning)
            .mock.calls.filter(([title]) =>
              title.includes('A1111 import failed'),
            )
        await vi.waitFor(() => expect(dropFinished).toBe(true))
        expect(droppedFileWarnings()).toHaveLength(expectedWarnings)
      },
    )

    it('reports user activation only once for the final active tab when multiple workflow files are dropped', async () => {
      app.canvas = fromPartial<LGraphCanvas>({
        ...createMockCanvas(),
        ds: createTestDragAndScale(),
        graph_mouse: [0, 0],
        adjustMouseEvent: vi.fn(),
      })
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const workflowStore = useRealWorkflowLifecycle()
      await useRealWorkflowService()
      const activated = vi.fn()
      workflowStore.onUserActivation(activated)

      const firstFile = createTestFile('first.json', 'application/json')
      const secondFile = createTestFile('second.json', 'application/json')
      vi.mocked(extractFilesFromDragEvent).mockResolvedValue([
        firstFile,
        secondFile,
      ])
      vi.mocked(getWorkflowDataFromFile).mockImplementation(async () => ({
        workflow: JSON.stringify(createWorkflowGraphData()),
      }))
      addScopedDropHandler()

      document.dispatchEvent(new DragEvent('drop'))

      await vi.waitFor(() =>
        expect(workflowStore.activeWorkflow?.path).toBe(
          'workflows/second.json',
        ),
      )
      await vi.waitFor(() => expect(activated).toHaveBeenCalledTimes(1))
      expect(activated.mock.calls.map(([wf]) => wf.path)).toEqual([
        'workflows/second.json',
      ])
    })

    it('keeps the first dropped workflow activation when a trailing plain image adds a node', async () => {
      app.canvas = fromPartial<LGraphCanvas>({
        ...createMockCanvas(),
        ds: createTestDragAndScale(),
        graph_mouse: [0, 0],
        adjustMouseEvent: vi.fn(),
      })
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const workflowStore = useRealWorkflowLifecycle()
      await useRealWorkflowService()
      const activated = vi.fn()
      workflowStore.onUserActivation(activated)

      const workflowFile = createTestFile('dropped.json', 'application/json')
      const plainImage = createTestFile('photo.png', 'image/png')
      vi.mocked(extractFilesFromDragEvent).mockResolvedValue([
        workflowFile,
        plainImage,
      ])
      vi.mocked(getWorkflowDataFromFile).mockImplementation(async (file) =>
        file === workflowFile
          ? { workflow: JSON.stringify(createWorkflowGraphData()) }
          : undefined,
      )
      vi.mocked(createNode).mockResolvedValue(createMockNode())
      addScopedDropHandler()

      document.dispatchEvent(new DragEvent('drop'))

      await vi.waitFor(() => expect(pasteImageNode).toHaveBeenCalledOnce())
      await vi.waitFor(() => expect(activated).toHaveBeenCalledTimes(1))
      expect(activated.mock.calls.map(([wf]) => wf.path)).toEqual([
        'workflows/dropped.json',
      ])
    })

    it('does not report user activation when dropping media without a workflow', async () => {
      app.canvas = fromPartial<LGraphCanvas>({
        ...createMockCanvas(),
        graph_mouse: [0, 0],
        adjustMouseEvent: vi.fn(),
      })
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      const workflowStore = useWorkflowStore()
      vi.mocked(workflowStore.isActive).mockRestore()
      const activated = vi.fn()
      workflowStore.onUserActivation(activated)

      vi.mocked(extractFilesFromDragEvent).mockResolvedValue([
        createTestFile('plain.png', 'image/png'),
      ])
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue(undefined)
      vi.mocked(createNode).mockResolvedValue(createMockNode())
      addScopedDropHandler()

      document.dispatchEvent(new DragEvent('drop'))

      await vi.waitFor(() => expect(pasteImageNode).toHaveBeenCalledOnce())
      expect(activated).not.toHaveBeenCalled()
    })
  })

  describe('user activation reporting', () => {
    it.for([
      {
        name: 'reports when loadGraphData has initiator user and stays active',
        options: { initiator: 'user' as const },
        expectedPaths: ['workflows/user-open.json'],
      },
      {
        name: 'does not report programmatic loadGraphData without initiator',
        options: {},
        expectedPaths: [],
      },
    ])('$name', async ({ options, expectedPaths }) => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      Reflect.set(mockCanvas, 'ds', { scale: 1, offset: [0, 0] })
      const workflowStore = useRealWorkflowLifecycle()
      await useRealWorkflowService()
      const activated = vi.fn()
      workflowStore.onUserActivation(activated)

      await app.loadGraphData(
        createWorkflowGraphData(),
        true,
        true,
        'user-open',
        options,
      )

      expect(activated.mock.calls.map(([wf]) => wf.path)).toEqual(expectedPaths)
    })

    it('does not report loadGraphData user activation when another tab becomes active before completion', async () => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      Reflect.set(mockCanvas, 'ds', { scale: 1, offset: [0, 0] })
      const workflowStore = useRealWorkflowLifecycle()
      await useRealWorkflowService()
      const other = markLoaded(
        new ComfyWorkflow({
          path: 'workflows/other.json',
          modified: 0,
          size: 0,
        }),
      )
      vi.mocked(runMissingModelPipeline).mockImplementationOnce(async () => {
        workflowStore.activeWorkflow = other
        return {
          missingModels: [],
          confirmedCandidates: [],
          surfaced: Promise.resolve(),
        }
      })
      const activated = vi.fn()
      workflowStore.onUserActivation(activated)

      await app.loadGraphData(
        createWorkflowGraphData(),
        true,
        true,
        'late-open',
        { initiator: 'user' },
      )

      expect(activated).not.toHaveBeenCalled()
    })

    it('reports user activation when replacing the active temporary tab in place', async () => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      Reflect.set(mockCanvas, 'ds', { scale: 1, offset: [0, 0] })
      const workflowStore = useRealWorkflowLifecycle()
      await useRealWorkflowService()
      await app.loadGraphData(
        createWorkflowGraphData(),
        true,
        true,
        'same-temp',
      )
      const activeTemp = workflowStore.activeWorkflow
      const activated = vi.fn()
      workflowStore.onUserActivation(activated)

      await app.loadGraphData(
        createWorkflowGraphData(),
        true,
        true,
        'same-temp',
        { initiator: 'user' },
      )

      expect(workflowStore.activeWorkflow).toBe(activeTemp)
      expect(activated.mock.calls).toEqual([[activeTemp]])
    })

    it('reports user activation for the reused unloaded saved tab when names match', async () => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      Reflect.set(mockCanvas, 'ds', { scale: 1, offset: [0, 0] })
      const workflowStore = useRealWorkflowLifecycle()
      await useRealWorkflowService()
      const saved = new ComfyWorkflow({
        path: 'workflows/saved-match.json',
        modified: 0,
        size: 10,
      })
      vi.mocked(fetch).mockResolvedValueOnce(
        Response.json(createWorkflowGraphData()),
      )
      vi.spyOn(workflowStore, 'getWorkflowByPath').mockImplementation((path) =>
        path === saved.path ? saved : null,
      )
      const activated = vi.fn()
      workflowStore.onUserActivation(activated)

      await app.loadGraphData(
        createWorkflowGraphData(),
        true,
        true,
        'saved-match',
        { initiator: 'user' },
      )

      expect(activated.mock.calls).toEqual([[saved]])
    })

    it.for([
      {
        name: 'reports API JSON import with initiator user',
        initiator: 'user' as const,
        expectedCount: 1,
      },
      {
        name: 'does not report API JSON import without initiator',
        initiator: undefined,
        expectedCount: 0,
      },
    ])('$name', async ({ initiator, expectedCount }) => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      Reflect.set(mockCanvas, 'ds', { scale: 1, offset: [0, 0] })
      const workflowStore = useRealWorkflowLifecycle()
      await useRealWorkflowService()
      const activated = vi.fn()
      workflowStore.onUserActivation(activated)

      await app.loadApiJson({}, 'api-import', { initiator })

      expect(activated).toHaveBeenCalledTimes(expectedCount)
    })

    it.for<{
      name: string
      file: File
      metadata: Record<string, string>
      initiator: 'user' | undefined
      expectedCount: number
    }>([
      {
        name: 'reports A1111 import when handleFile has initiator user',
        file: createTestFile('a1111.png', 'image/png'),
        metadata: {
          parameters: 'positive\nNegative prompt: negative\nSteps: 20',
        },
        initiator: 'user',
        expectedCount: 1,
      },
      {
        name: 'does not report A1111 import without initiator',
        file: createTestFile('a1111.png', 'image/png'),
        metadata: {
          parameters: 'positive\nNegative prompt: negative\nSteps: 20',
        },
        initiator: undefined,
        expectedCount: 0,
      },
      {
        name: 'reports API-format JSON file when handleFile has initiator user',
        file: createTestFile('api-workflow.json', 'application/json'),
        metadata: {
          prompt: JSON.stringify({
            '1': { class_type: 'KSampler', inputs: {} },
          }),
        },
        initiator: 'user',
        expectedCount: 1,
      },
      {
        name: 'does not report API-format JSON file without initiator',
        file: createTestFile('api-workflow.json', 'application/json'),
        metadata: {
          prompt: JSON.stringify({
            '1': { class_type: 'KSampler', inputs: {} },
          }),
        },
        initiator: undefined,
        expectedCount: 0,
      },
    ])('$name', async ({ file, metadata, initiator, expectedCount }) => {
      const graph = new LGraph()
      Reflect.set(app, 'rootGraphInternal', graph)
      Reflect.set(mockCanvas, 'ds', { scale: 1, offset: [0, 0] })
      const workflowStore = useRealWorkflowLifecycle()
      await useRealWorkflowService()
      vi.mocked(getWorkflowDataFromFile).mockResolvedValue(metadata)
      mockImportA1111.mockResolvedValue('imported')
      const activated = vi.fn()
      workflowStore.onUserActivation(activated)

      await app.handleFile(file, 'file_button', { initiator })

      expect(activated).toHaveBeenCalledTimes(expectedCount)
    })
  })

  describe('canvas keybindings', () => {
    const origProcessKey = LGraphCanvas.prototype.processKey

    afterEach(() => {
      LGraphCanvas.prototype.processKey = origProcessKey
    })

    it('routes canvas keydown through the keybinding service before litegraph', () => {
      const executeCanvasKeybinding = vi.fn(() => true)
      vi.spyOn(keybindingServiceModule, 'useKeybindingService').mockReturnValue(
        fromPartial<
          ReturnType<typeof keybindingServiceModule.useKeybindingService>
        >({ executeCanvasKeybinding }),
      )
      ;(
        app as unknown as { addProcessKeyHandler(): void }
      ).addProcessKeyHandler()

      const graph = new LGraph()
      const change = vi.spyOn(graph, 'change')
      const canvas = fromPartial<LGraphCanvas>({
        graph,
        selectedItems: new Set(),
      })
      const event = new KeyboardEvent('keydown', {
        key: 'F9',
        cancelable: true,
      })

      LGraphCanvas.prototype.processKey.call(canvas, event)

      expect(executeCanvasKeybinding).toHaveBeenCalledWith(event)
      expect(change).toHaveBeenCalledOnce()
    })

    it('falls through to litegraph when the keybinding service declines the event', () => {
      const executeCanvasKeybinding = vi.fn(() => false)
      vi.spyOn(keybindingServiceModule, 'useKeybindingService').mockReturnValue(
        fromPartial<
          ReturnType<typeof keybindingServiceModule.useKeybindingService>
        >({ executeCanvasKeybinding }),
      )
      const processKey = vi.fn(function (this: LGraphCanvas) {
        this.graph?.change()
      })
      LGraphCanvas.prototype.processKey = processKey
      ;(
        app as unknown as { addProcessKeyHandler(): void }
      ).addProcessKeyHandler()

      const graph = new LGraph()
      const change = vi.spyOn(graph, 'change')
      const canvas = fromPartial<LGraphCanvas>({
        graph,
        selectedItems: new Set(),
      })
      const event = new KeyboardEvent('keydown', {
        key: 'F9',
        cancelable: true,
      })

      LGraphCanvas.prototype.processKey.call(canvas, event)

      expect(executeCanvasKeybinding).toHaveBeenCalledWith(event)
      expect(processKey).toHaveBeenCalledWith(event)
      expect(change).toHaveBeenCalledOnce()
      expect(event.defaultPrevented).toBe(false)
    })
  })
})

describe('ComfyApp.disposeCanvasResize', () => {
  it('does not start the canvas after its view unmounts during workflow sync', async () => {
    const app = new ComfyApp()
    const canvas = document.createElement('canvas')
    vi.mocked(initDefaultWorkflow).mockResolvedValueOnce(undefined)
    const sync = vi
      .spyOn(bootstrapTracer, 'settle')
      .mockResolvedValueOnce(undefined)
    const createGraph = vi.spyOn(app, 'createRootGraph')

    const setup = app.setup(canvas)
    expect(sync).toHaveBeenCalledWith(
      'bootstrap/sync-workflows',
      expect.any(Function),
    )
    app.disposeCanvasResize(canvas)
    await setup

    expect(createGraph).not.toHaveBeenCalled()
  })

  it('keeps resizing after an unrelated canvas is disposed, then stops for its own canvas', async () => {
    const app = new ComfyApp()
    const canvas = document.createElement('canvas')
    const context = new Proxy({}, { get: () => vi.fn() })
    vi.spyOn(canvas, 'getContext').mockReturnValue(fromAny(context))
    const stop = vi.fn()
    vi.mocked(useCanvasResize).mockReturnValueOnce(stop)
    vi.mocked(initDefaultWorkflow).mockResolvedValueOnce(undefined)
    vi.spyOn(bootstrapTracer, 'settle').mockResolvedValueOnce(undefined)
    const store = useSettingStore()
    let releaseStartup!: () => void
    vi.spyOn(store, 'activateExtensionSettingCallbacks').mockReturnValueOnce(
      new Promise<void>((resolve) => {
        releaseStartup = resolve
      }),
    )

    const setup = app.setup(canvas)
    await vi.waitFor(() => expect(useCanvasResize).toHaveBeenCalledOnce())

    app.disposeCanvasResize(document.createElement('canvas'))
    expect(stop).not.toHaveBeenCalled()

    app.disposeCanvasResize(canvas)
    expect(stop).toHaveBeenCalledOnce()

    releaseStartup()
    await setup.catch(() => {})
  })
})
