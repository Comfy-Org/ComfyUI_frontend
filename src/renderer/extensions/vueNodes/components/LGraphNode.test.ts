import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import { LGraphEventMode, TitleMode } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf, toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  createNodeExecutionId,
  createNodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { fireEvent, render, screen, within } from '@testing-library/vue'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref, shallowRef } from 'vue'
import type { PropType } from 'vue'
import type { ComponentProps } from 'vue-component-type-helpers'
import { createI18n } from 'vue-i18n'

import type { usePromotedPreviews } from '@/composables/node/usePromotedPreviews'
import {
  CANVAS_IMAGE_PREVIEW_WIDGET,
  SUBGRAPH_HOST_PREVIEW,
} from '@/core/graph/subgraph/preview/mediaPreviewName'
import { toSelectableKey } from '@/core/selection/selectionState'
import { setSelectedIn } from '@/core/selection/selectionStore'
import {
  LGraph,
  LGraphNode as GraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import type {
  INodeOutputSlot,
  LGraphNode as LiteGraphNode,
} from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { resizeNodeLayout } from '@/renderer/core/layout/operations/graphLayoutAttachment'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { useTransformState } from '@/renderer/core/layout/transform/useTransformState'
import LGraphNode from '@/renderer/extensions/vueNodes/components/LGraphNode.vue'
import type NodeWidgets from '@/renderer/extensions/vueNodes/components/NodeWidgets.vue'
import type { useNodeEventHandlers } from '@/renderer/extensions/vueNodes/composables/useNodeEventHandlers'
import { useMountedNodeSize } from '@/renderer/extensions/vueNodes/composables/useVueNodeResizeTracking'
import type { ResizeCallbackPayload } from '@/renderer/extensions/vueNodes/interactions/resize/useNodeResize'
import { useNodeLayout } from '@/renderer/extensions/vueNodes/layout/useNodeLayout'
import { app } from '@/scripts/app'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useWidgetPreviewDisplayStore } from '@/stores/widgetPreviewDisplayStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { NodePreviewPart } from '@/systems/nodePreviewSystem'
import { nodeError, validationError } from '@/utils/__tests__/nodeErrorHelpers'
import { getNodeByLocatorId } from '@/utils/graphTraversalUtil'

type ResizeCallback = (
  result: ResizeCallbackPayload,
  element: HTMLElement,
) => void

type PromotedPreviews = ReturnType<
  typeof usePromotedPreviews
>['promotedPreviews']['value']

const mockData = vi.hoisted(() => ({
  mockExecuting: false,
  mockProgress: undefined as number | undefined,
  mockLgraphNode: null as Record<string, unknown> | null,
  resizeCallback: null as ResizeCallback | null,
  livePreviewUrl: '',
  promotedPreviews: [] as PromotedPreviews,
}))
const baseLgraphNodeMock = {
  hideOutputImages: false,
  inputs: [],
  isSubgraphNode: () => false,
  computeSize: (): [number, number] => [140, 26],
  title_buttons: [],
}
const mockNodeEventHandlers = vi.hoisted(
  (): ReturnType<typeof useNodeEventHandlers> => ({
    handleNodeCollapse: vi.fn(),
    handleNodeRightClick: vi.fn(),
    handleNodeTitleUpdate: vi.fn(),
  }),
)

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/utils/graphTraversalUtil'))
vi.mocked(getNodeByLocatorId).mockImplementation(() =>
  fromAny<LiteGraphNode, unknown>(
    mockData.mockLgraphNode ?? baseLgraphNodeMock,
  ),
)

vi.mock(import('@/renderer/core/layout/transform/useTransformState'))

vi.mock(
  import('@/renderer/extensions/vueNodes/composables/useNodeEventHandlers'),
  () => ({ useNodeEventHandlers: () => mockNodeEventHandlers }),
)

vi.mock(
  import('@/renderer/extensions/vueNodes/composables/useVueNodeResizeTracking'),
  () => ({
    useMountedNodeSize: vi.fn(),
  }),
)

vi.mock<unknown>(import('@/scripts/app'), () => {
  const rootGraph: Record<string, unknown> = {
    id: 'graph-test',
    getNodeById: vi.fn(),
    nodes: [],
    subgraphs: new Map(),
  }
  rootGraph.rootGraph = rootGraph
  return {
    app: {
      rootGraph,
      rootGraphOrUndefined: rootGraph,
      canvas: { setDirty: vi.fn() },
      nodeOutputs: {},
      nodePreviewImages: {},
      getPreviewFormatParam: () => '',
      getRandParam: () => '',
    },
  }
})

vi.mock(import('@/composables/useErrorHandling'))

vi.mock<unknown>(
  import('@/renderer/extensions/vueNodes/layout/useNodeLayout'),
  () => ({
    useNodeLayout: vi.fn(() => ({
      position: shallowRef({ x: 100, y: 50 }),
      size: computed(() => ({ width: 200, height: 100 })),
      zIndex: 0,
      startDrag: vi.fn(),
      handleDrag: vi.fn(),
      endDrag: vi.fn(),
      moveTo: vi.fn(),
    })),
  }),
)

vi.mock(
  import('@/renderer/extensions/vueNodes/execution/useNodeExecutionState'),
  () => ({
    useNodeExecutionState: vi.fn(() => ({
      executing: computed(() => mockData.mockExecuting),
      progress: computed(() => mockData.mockProgress),
      progressPercentage: computed(() => undefined),
      progressState: computed(() => undefined),
      executionState: computed(() => 'idle' as const),
    })),
  }),
)

vi.mock<unknown>(
  import('@/renderer/extensions/vueNodes/preview/useNodePreviewState'),
  () => ({
    useNodePreviewState: vi.fn(() => ({
      latestPreviewUrl: computed(() => mockData.livePreviewUrl),
      shouldShowPreviewImg: computed(() => !!mockData.livePreviewUrl),
    })),
  }),
)

vi.mock(import('@/composables/node/usePromotedPreviews'), () => ({
  usePromotedPreviews: vi.fn(() => ({
    promotedPreviews: computed(() => mockData.promotedPreviews),
  })),
}))

vi.mock(
  import('@/renderer/extensions/vueNodes/interactions/resize/useNodeResize'),
  () => ({
    useNodeResize: vi.fn((resizeCallback: ResizeCallback) => {
      mockData.resizeCallback = resizeCallback
      return {
        startResize: vi.fn(),
        isResizing: ref(false),
      }
    }),
  }),
)

vi.mock(import('@/renderer/core/layout/operations/graphLayoutAttachment'), {
  spy: true,
})

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: {
        error: 'Error',
      },
      rightSidePanel: {
        errors: 'Issues',
        showAdvancedShort: 'Show Advanced',
        showAdvancedInputsButton: 'Show Advanced Inputs',
      },
      'Node Render Error': 'Node Render Error',
    },
  },
})

function getNodeRoot(container: Element): HTMLElement {
  return container.firstElementChild as HTMLElement
}

function renderLGraphNode(props: ComponentProps<typeof LGraphNode>) {
  return render(LGraphNode, {
    props,
    global: {
      plugins: [getActivePinia()!, i18n],
      stubs: {
        NodeHeader: true,
        NodeSlots: true,
        NodeWidgets: {
          props: {
            nodeData: Object as PropType<NodeState>,
            processedWidgetModel: {
              type: Object as PropType<
                NonNullable<
                  ComponentProps<typeof NodeWidgets>['processedWidgetModel']
                >
              >,
              required: true,
            },
          },
          template:
            '<div data-testid="node-widgets">{{ processedWidgetModel.processedWidgets.map((widget) => widget.widgetId).join(",") }}</div>',
        },
        NodeContent: {
          props: ['media', 'sourceExecutionId'],
          template:
            '<div data-testid="node-content" :data-source-execution-id="sourceExecutionId">{{ media?.items?.map((item) => item.filename).join(",") }}</div>',
        },
        SlotConnectionDot: true,
      },
    },
  })
}
function seedNodeOutputs(images: ResultItem[]) {
  const outputs = useNodeOutputStore()
  outputs.setOutputsByLocatorId(createNodeLocatorId(null, 'test-node-123'), {
    images,
  })
  vi.mocked(outputs.getNodeOutputs).mockImplementation(
    () => outputs.nodeOutputs['test-node-123'],
  )
  return outputs
}

const mockNodeData: NodeState = {
  id: toNodeId('test-node-123'),
  graphId: 'test-graph',
  title: 'Test Node',
  type: 'TestNode',
  mode: 0,
  flags: {},
  inputs: [],
  outputs: [],
  properties: {},
}

const mockRerouteNodeData: NodeState = {
  ...mockNodeData,
  id: toNodeId('reroute-node-1'),
  title: '',
  type: 'Reroute',
  titleMode: TitleMode.NO_TITLE,
}

function selectMockNode() {
  const graph: Record<string, unknown> = {
    id: mockNodeData.graphId,
    getNodeById: () => null,
    subgraphs: new Map(),
  }
  graph.rootGraph = graph
  useCanvasStore().currentGraph = fromAny(graph)
  setSelectedIn(
    graphScopeOf(fromAny(graph)),
    toSelectableKey('node', mockNodeData.id),
    true,
  )
}

const mockRootGraphId = toRootGraphId(mockNodeData.graphId)

function showMockRootGraph() {
  const graph = new LGraph()
  graph.id = mockNodeData.graphId
  useCanvasStore().currentGraph = graph
}

describe('LGraphNode', () => {
  beforeEach(() => {
    vi.mocked(getNodeByLocatorId).mockImplementation(() =>
      fromAny<LiteGraphNode, unknown>(
        mockData.mockLgraphNode ?? { ...baseLgraphNodeMock },
      ),
    )
    mockData.mockExecuting = false
    mockData.mockProgress = undefined
    mockData.mockLgraphNode = null
    mockData.resizeCallback = null
    mockData.livePreviewUrl = ''
    mockData.promotedPreviews = []
    app.dragOverNode = null
    layoutStore.isDraggingVueNodes.value = false

    const canvasStore = useCanvasStore()
    canvasStore.selectedNodeIds.clear()
    canvasStore.currentGraph = null
    const settingStore = useSettingStore()
    useWidgetValueStore().clearGraph('graph-test')
    vi.mocked(settingStore.get).mockImplementation((key) => {
      if (key === 'Comfy.RightSidePanel.ShowErrorsTab') return true
      if (key === 'Comfy.Node.AlwaysShowAdvancedWidgets') return false
      if (key === 'Comfy.Node.Opacity') return 1
    })
  })

  it('exposes its id and type as data attributes', () => {
    const { container } = renderLGraphNode({ nodeData: mockNodeData })

    expect(getNodeRoot(container)).toHaveAttribute(
      'data-node-id',
      'test-node-123',
    )
    expect(getNodeRoot(container)).toHaveAttribute('data-node-type', 'TestNode')
  })

  it('follows a position change after a drag has ended', async () => {
    const layout = useNodeLayout(mockNodeData.id)
    vi.mocked(useNodeLayout).mockReturnValue(layout)
    const { container } = renderLGraphNode({ nodeData: mockNodeData })
    const root = getNodeRoot(container)
    const heldTransforms = () =>
      root
        .getAnimations()
        .flatMap(({ effect }) =>
          effect instanceof KeyframeEffect
            ? effect.getKeyframes().map(({ transform }) => transform)
            : [],
        )

    layoutStore.isDraggingVueNodes.value = true
    layout.position.value = { x: 300, y: 200 }
    await nextTick()
    expect(heldTransforms()).toEqual([
      'translate(300px, 170px)',
      'translate(300px, 170px)',
    ])

    layoutStore.isDraggingVueNodes.value = false
    await nextTick()
    layout.position.value = { x: 10, y: 20 }
    await nextTick()

    expect(root.style.transform).toBe('translate(10px, -10px)')
    expect(heldTransforms()).toEqual([])
  })

  it('binds the node context menu handler to the root element', async () => {
    const { container } = renderLGraphNode({ nodeData: mockNodeData })

    await fireEvent.contextMenu(getNodeRoot(container))

    expect(mockNodeEventHandlers.handleNodeRightClick).toHaveBeenCalledWith(
      expect.any(MouseEvent),
      mockNodeData.id,
    )
  })

  it('should render node title', () => {
    const { container } = render(LGraphNode, {
      props: { nodeData: mockNodeData },
      global: {
        plugins: [getActivePinia()!, i18n],
        stubs: {
          NodeSlots: true,
          NodeWidgets: true,
          NodeContent: true,
          SlotConnectionDot: true,
        },
      },
    })

    expect(container.textContent).toContain('Test Node')
  })

  it('renders a customtext widget registered by graph mutations', async () => {
    const fakeRootGraph: Record<string, unknown> = {
      id: 'graph-test',
      getNodeById: () => null,
      subgraphs: new Map(),
    }
    fakeRootGraph.rootGraph = fakeRootGraph
    useCanvasStore().currentGraph = fromAny(fakeRootGraph)
    useWidgetValueStore().registerWidget(
      widgetId('graph-test', mockNodeData.id, 'prompt'),
      {
        name: 'prompt',
        type: 'customtext',
        value: 'A projected prompt',
        options: {},
        label: 'prompt',
      },
      {},
    )

    render(LGraphNode, {
      props: {
        nodeData: { ...mockNodeData, graphId: 'graph-test' },
      },
      global: {
        plugins: [getActivePinia()!, i18n],
        stubs: {
          AsyncComponentWrapper: {
            props: ['modelValue'],
            template: '<textarea :value="modelValue" />',
          },
          NodeHeader: true,
          NodeSlots: true,
          NodeContent: true,
          SlotConnectionDot: true,
        },
      },
    })

    expect(await screen.findByRole('textbox')).toHaveValue('A projected prompt')
  })

  it.for([
    { tier: 'advanced' as const, expectedHeight: '130px' },
    { tier: 'shown' as const, expectedHeight: '362px' },
  ])(
    'reserves image preview height only for a $tier expanding widget',
    ({ tier, expectedHeight }) => {
      const fakeRootGraph: Record<string, unknown> = {
        id: 'graph-test',
        getNodeById: () => null,
        subgraphs: new Map(),
      }
      fakeRootGraph.rootGraph = fakeRootGraph
      useCanvasStore().currentGraph = fromAny(fakeRootGraph)
      useWidgetValueStore().registerWidget(
        widgetId('graph-test', mockNodeData.id, 'prompt'),
        { name: 'prompt', type: 'customtext', value: '', options: {} },
        {},
        {
          surfaces: { canvas: 'shown', vueNode: tier, panel: tier },
          suppression: {
            byExtension: false,
            byConnection: false,
            byUser: false,
          },
        },
      )
      seedNodeOutputs([{ filename: 'output.png', type: 'output' }])

      const { container } = renderLGraphNode({
        nodeData: { ...mockNodeData, graphId: 'graph-test' },
      })

      expect(
        getNodeRoot(container).style.getPropertyValue('--node-height'),
      ).toBe(expectedHeight)
    },
  )

  it('reconciles the preview reserve once across resize and preview removal', async () => {
    const fakeRootGraph: Record<string, unknown> = {
      id: 'graph-test',
      getNodeById: () => mockData.mockLgraphNode,
      subgraphs: new Map(),
    }
    fakeRootGraph.rootGraph = fakeRootGraph
    mockData.mockLgraphNode = { ...baseLgraphNodeMock }
    useCanvasStore().currentGraph = fromAny(fakeRootGraph)
    useWidgetValueStore().registerWidget(
      widgetId('graph-test', mockNodeData.id, 'prompt'),
      { name: 'prompt', type: 'customtext', value: '', options: {} },
    )
    const outputs = seedNodeOutputs([
      { filename: 'output.png', type: 'output' },
    ])
    const { container } = renderLGraphNode({
      nodeData: { ...mockNodeData, graphId: 'graph-test' },
    })

    mockData.resizeCallback?.(
      {
        size: { width: 300, height: 500 },
        position: { x: 10, y: 20 },
      },
      document.createElement('div'),
    )
    expect(resizeNodeLayout).toHaveBeenLastCalledWith(
      mockData.mockLgraphNode,
      { width: 300, height: 238 },
      expect.objectContaining({ position: { x: 10, y: 20 } }),
    )

    outputs.removeNodeOutputs(toNodeId('test-node-123'))
    await nextTick()
    expect(getNodeRoot(container).style.getPropertyValue('--node-height')).toBe(
      '130px',
    )

    outputs.setOutputsByLocatorId(createNodeLocatorId(null, 'test-node-123'), {
      images: [{ filename: 'output.png', type: 'output' }],
    })
    await nextTick()
    expect(getNodeRoot(container).style.getPropertyValue('--node-height')).toBe(
      '362px',
    )

    mockData.resizeCallback?.(
      {
        size: { width: 300, height: 500 },
        position: { x: 10, y: 20 },
      },
      document.createElement('div'),
    )
    expect(vi.mocked(resizeNodeLayout).mock.calls.at(-1)?.[1].height).toBe(238)
  })

  it('should apply selected styling when selected prop is true', async () => {
    selectMockNode()

    const { container } = renderLGraphNode({ nodeData: mockNodeData })
    const root = getNodeRoot(container)

    expect(root).toHaveAttribute('data-emphasized', 'true')

    const overlay = screen.getByTestId('node-state-outline-overlay')
    expect(overlay).toHaveClass('border-foreground')
  })

  it('should render progress indicator when executing prop is true', () => {
    mockData.mockExecuting = true

    renderLGraphNode({ nodeData: mockNodeData })

    const overlay = screen.getByTestId('node-state-outline-overlay')
    expect(overlay).toHaveClass('border-primary')
  })

  it('shows no progress fill while the node is not executing', () => {
    mockData.mockProgress = 0.35

    renderLGraphNode({ nodeData: mockNodeData })

    expect(screen.queryByTestId('node-progress-fill')).not.toBeInTheDocument()
  })

  it('hides a linked core LoadImage input preview', () => {
    mockData.mockLgraphNode = {
      ...baseLgraphNodeMock,
      constructor: {
        comfyClass: 'LoadImage',
        nodeData: { isCoreNode: true },
      },
      inputs: [{ name: 'image', widget: { name: 'image' } }],
      isInputConnected: vi.fn(() => true),
    }
    seedNodeOutputs([{ filename: 'input.png', type: 'input' }])

    renderLGraphNode({
      nodeData: {
        ...mockNodeData,
        type: 'LoadImage',
      },
    })

    expect(screen.queryByTestId('node-content')).not.toBeInTheDocument()
  })

  it.for([
    { hideOutputImages: undefined, chosen: undefined, previewCount: 0 },
    { hideOutputImages: true, chosen: undefined, previewCount: 0 },
    { hideOutputImages: false, chosen: undefined, previewCount: 1 },
    {
      hideOutputImages: true,
      chosen: { mode: 'shown' as const },
      previewCount: 1,
    },
    {
      hideOutputImages: false,
      chosen: { mode: 'hidden' as const },
      previewCount: 0,
    },
  ])(
    'renders $previewCount default previews with hideOutputImages=$hideOutputImages and display $chosen',
    ({ hideOutputImages, chosen, previewCount }) => {
      const rootGraph: Record<string, unknown> = {
        id: 'graph-test',
        getNodeById: () => mockData.mockLgraphNode,
        subgraphs: new Map(),
      }
      rootGraph.rootGraph = rootGraph
      useCanvasStore().currentGraph = fromAny(rootGraph)
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        graph: rootGraph,
        hideOutputImages,
        widgets: [{ name: 'custom_widget', type: 'custom' }],
        onDrawBackground: vi.fn(),
      }
      useWidgetPreviewDisplayStore().set(
        widgetId('graph-test', mockNodeData.id, CANVAS_IMAGE_PREVIEW_WIDGET),
        chosen,
      )
      seedNodeOutputs([{ filename: 'comparison.png', type: 'temp' }])

      renderLGraphNode({ nodeData: { ...mockNodeData, graphId: 'graph-test' } })

      expect(screen.queryAllByTestId('node-content')).toHaveLength(previewCount)
    },
  )

  it('shows images and a video from one run as separate previews', () => {
    const outputs = seedNodeOutputs([
      { filename: 'output.png', type: 'output' },
    ])
    outputs.setOutputsByLocatorId(createNodeLocatorId(null, 'test-node-123'), {
      images: [{ filename: 'output.png', type: 'output' }],
      video: [{ filename: 'output.webm', type: 'output' }],
    })

    renderLGraphNode({ nodeData: mockNodeData })

    expect(
      screen.getAllByTestId('node-content').map((el) => el.textContent),
    ).toEqual(['output.png', 'output.webm'])
  })

  it.for([
    { bucket: 'video', filename: 'output.webm' },
    { bucket: 'audio', filename: 'output.flac' },
    { bucket: 'gifs', filename: 'output.gif' },
  ])(
    'shows $bucket outputs without an images bucket',
    ({ bucket, filename }) => {
      const outputs = seedNodeOutputs([])
      outputs.setOutputsByLocatorId(
        createNodeLocatorId(null, 'test-node-123'),
        {
          [bucket]: [{ filename, type: 'output' }],
        },
      )

      renderLGraphNode({ nodeData: mockNodeData })

      expect(screen.getByTestId('node-content')).toHaveTextContent(filename)
    },
  )

  it('leaves audio output to the audio player widget on PreviewAudio', () => {
    const rootGraph: Record<string, unknown> = {
      id: 'graph-test',
      getNodeById: () => mockData.mockLgraphNode,
      subgraphs: new Map(),
    }
    rootGraph.rootGraph = rootGraph
    useCanvasStore().currentGraph = fromAny(rootGraph)
    mockData.mockLgraphNode = {
      ...baseLgraphNodeMock,
      graph: rootGraph,
      constructor: {
        comfyClass: 'PreviewAudio',
        nodeData: { isCoreNode: true },
      },
    }
    useWidgetValueStore().registerWidget(
      widgetId('graph-test', mockNodeData.id, 'audioUI'),
      { type: 'audioUI', value: '', options: {} },
    )
    const outputs = seedNodeOutputs([])
    outputs.setOutputsByLocatorId(createNodeLocatorId(null, 'test-node-123'), {
      audio: [{ filename: 'preview.flac', type: 'temp' }],
    })

    renderLGraphNode({
      nodeData: {
        ...mockNodeData,
        graphId: 'graph-test',
        type: 'PreviewAudio',
      },
    })

    expect(screen.getByTestId('node-widgets')).toHaveTextContent('audioUI')
    expect(screen.queryByTestId('node-content')).not.toBeInTheDocument()
  })

  it('hides the audio player widget when the user hides the preview', () => {
    const rootGraph: Record<string, unknown> = {
      id: 'graph-test',
      getNodeById: () => mockData.mockLgraphNode,
      subgraphs: new Map(),
    }
    rootGraph.rootGraph = rootGraph
    useCanvasStore().currentGraph = fromAny(rootGraph)
    mockData.mockLgraphNode = {
      ...baseLgraphNodeMock,
      graph: rootGraph,
      constructor: {
        comfyClass: 'PreviewAudio',
        nodeData: { isCoreNode: true },
      },
    }
    useWidgetValueStore().registerWidget(
      widgetId('graph-test', mockNodeData.id, 'audioUI'),
      { type: 'audioUI', value: '', options: {} },
    )
    useWidgetValueStore().registerWidget(
      widgetId('graph-test', mockNodeData.id, 'filename_prefix'),
      { type: 'text', value: 'audio', options: {} },
    )
    useWidgetPreviewDisplayStore().set(
      widgetId('graph-test', mockNodeData.id, CANVAS_IMAGE_PREVIEW_WIDGET),
      { mode: 'hidden' },
    )

    renderLGraphNode({
      nodeData: {
        ...mockNodeData,
        graphId: 'graph-test',
        type: 'PreviewAudio',
      },
    })

    expect(screen.getByTestId('node-widgets').textContent).toBe(
      widgetId('graph-test', mockNodeData.id, 'filename_prefix'),
    )
  })

  it('resolves a replacement graph node when node state is rebuilt with the same id', async () => {
    mockData.mockLgraphNode = {
      ...baseLgraphNodeMock,
      hideOutputImages: true,
    }
    seedNodeOutputs([{ filename: 'output.png', type: 'output' }])
    const { rerender } = renderLGraphNode({ nodeData: mockNodeData })

    expect(screen.queryByTestId('node-content')).not.toBeInTheDocument()

    mockData.mockLgraphNode = {
      ...baseLgraphNodeMock,
      hideOutputImages: false,
    }
    await rerender({ nodeData: { ...mockNodeData } })

    expect(screen.getByTestId('node-content')).toHaveTextContent('output.png')
  })

  it('keeps legacy video files without adding text outputs to the preview', () => {
    const outputs = seedNodeOutputs([])
    outputs.setOutputsByLocatorId(createNodeLocatorId(null, 'test-node-123'), {
      text: ['Video saved'],
      images: [{ filename: 'output.mp4', type: 'output' }],
      animated: [true],
    })

    renderLGraphNode({ nodeData: mockNodeData })

    expect(screen.getByTestId('node-content')).toHaveTextContent(
      /^output\.mp4$/,
    )
  })

  it('keeps an executed output preview when the LoadImage selector is linked', () => {
    mockData.mockLgraphNode = {
      ...baseLgraphNodeMock,
      constructor: {
        comfyClass: 'LoadImage',
        nodeData: { isCoreNode: true },
      },
      inputs: [{ name: 'image', widget: { name: 'image' } }],
      isInputConnected: vi.fn(() => true),
    }
    seedNodeOutputs([{ filename: 'output.png', type: 'output' }])

    renderLGraphNode({
      nodeData: {
        ...mockNodeData,
        type: 'LoadImage',
      },
    })

    expect(screen.getByTestId('node-content')).toBeInTheDocument()
  })

  it.for([
    { label: 'numeric', rawId: '9' },
    {
      label: 'insert_workflow-remapped',
      rawId: 'insert:0fbd38ecb13037d0b3b0ca78b8a20a5a:root:node:9',
    },
  ])(
    'renders an executed output stored under the $label node locator',
    ({ rawId }) => {
      const fakeRootGraph: Record<string, unknown> = {
        id: 'graph-test',
        getNodeById: () => null,
        subgraphs: new Map(),
      }
      fakeRootGraph.rootGraph = fakeRootGraph
      useCanvasStore().currentGraph = fromAny(fakeRootGraph)
      const nodeId = toNodeId(rawId)
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        id: nodeId,
        graph: fakeRootGraph,
      }
      useNodeOutputStore().setOutputsByLocatorId(
        createNodeLocatorId(null, nodeId),
        {
          images: [{ filename: 'output.png', type: 'output' }],
        },
      )

      renderLGraphNode({
        nodeData: { ...mockNodeData, id: nodeId, graphId: 'graph-test' },
      })

      expect(screen.getByTestId('node-content')).toHaveTextContent('output.png')
    },
  )

  describe('a subgraph node during a run', () => {
    const exposure = {
      name: '$$canvas-image-preview',
      sourceNodeId: toNodeId(10),
      sourceExecutionId: createNodeExecutionId([5, 10]),
      sourceWidgetName: '$$canvas-image-preview',
    }
    const exposedImage: NodePreviewPart = {
      kind: 'media',
      type: 'image',
      items: [
        {
          filename: 'exposed.png',
          mediaType: 'images',
          nodeId: '10',
          subfolder: '',
        },
      ],
    }

    it.for<{
      shows: string
      promotedPreviews: PromotedPreviews
      urls: string[]
      exposedOutputRegions: number
    }>([
      {
        shows: 'one live preview per interior source running in parallel',
        promotedPreviews: [],
        urls: ['blob:ten', 'blob:eleven'],
        exposedOutputRegions: 0,
      },
      {
        shows: 'the live previews inside below an exposed final output',
        promotedPreviews: [
          {
            ...exposure,
            sourceNodeId: toNodeId(12),
            parts: [
              {
                kind: 'media',
                type: 'image',
                items: [
                  {
                    filename: 'exposed.png',
                    mediaType: 'images',
                    nodeId: '12',
                    subfolder: '',
                  },
                ],
              },
            ],
          },
        ],
        urls: ['blob:ten', 'blob:eleven'],
        exposedOutputRegions: 1,
      },
      {
        shows: 'an exposed source once, in its exposure',
        promotedPreviews: [
          {
            ...exposure,
            parts: [{ kind: 'live', source: '5:10', url: 'blob:ten' }],
          },
        ],
        urls: ['blob:ten', 'blob:eleven'],
        exposedOutputRegions: 0,
      },
    ])('shows $shows', ({ promotedPreviews, urls, exposedOutputRegions }) => {
      const rootGraph: Record<string, unknown> = {
        id: 'graph-test',
        getNodeById: () => undefined,
      }
      rootGraph.rootGraph = rootGraph
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        id: toNodeId(5),
        graph: rootGraph,
        isSubgraphNode: () => true,
      }
      mockData.promotedPreviews = promotedPreviews
      vi.mocked(useNodeOutputStore().getPreviewImagesInside).mockReturnValue([
        { executionId: '5:10', urls: ['blob:ten'] },
        { executionId: '5:11', urls: ['blob:eleven'] },
      ])

      renderLGraphNode({ nodeData: mockNodeData })

      expect({
        urls: screen
          .getAllByRole('img', { name: 'g.liveSamplingPreview' })
          .map((img) => img.getAttribute('src')),
        exposedOutputRegions: screen
          .queryAllByTestId('node-preview-region')
          .filter((region) => within(region).queryByText(/exposed\.png/))
          .length,
      }).toEqual({ urls, exposedOutputRegions })
    })

    it('tells an exposed output which interior execution supplied it', () => {
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        id: toNodeId(5),
        isSubgraphNode: () => true,
      }
      mockData.promotedPreviews = [{ ...exposure, parts: [exposedImage] }]

      renderLGraphNode({ nodeData: mockNodeData })

      expect(screen.getByTestId('node-content').dataset.sourceExecutionId).toBe(
        '5:10',
      )
    })

    it('keeps exposed previews first when the preview zone is shown', () => {
      const rootGraph: Record<string, unknown> = {
        id: 'graph-test',
        getNodeById: () => mockData.mockLgraphNode,
        subgraphs: new Map(),
      }
      rootGraph.rootGraph = rootGraph
      useCanvasStore().currentGraph = fromAny(rootGraph)
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        id: toNodeId(5),
        graph: rootGraph,
        isSubgraphNode: () => true,
      }
      mockData.promotedPreviews = [
        { ...exposure, parts: [exposedImage] },
        {
          ...exposure,
          name: 'second exposure',
          parts: [{ kind: 'live', source: '5:11', url: 'blob:eleven' }],
        },
      ]
      useWidgetPreviewDisplayStore().set(
        widgetId('graph-test', mockNodeData.id, SUBGRAPH_HOST_PREVIEW),
        { mode: 'shown' },
      )

      renderLGraphNode({ nodeData: { ...mockNodeData, graphId: 'graph-test' } })

      expect(
        screen.getAllByTestId('node-preview-region').map((region) => ({
          output: within(region).queryByText(/exposed\.png/) !== null,
          live: within(region)
            .queryByRole('img', { name: 'g.liveSamplingPreview' })
            ?.getAttribute('src'),
        })),
      ).toEqual([
        { output: true, live: undefined },
        { output: false, live: 'blob:eleven' },
        { output: false, live: undefined },
      ])
    })
  })

  it('restores only the core LoadAudio input player on disconnect', async () => {
    const isAudioLinked = ref(true)
    mockData.mockLgraphNode = {
      ...baseLgraphNodeMock,
      constructor: {
        comfyClass: 'LoadAudio',
        nodeData: { isCoreNode: true },
      },
      inputs: [{ name: 'audio', widget: { name: 'audio' } }],
      isInputConnected: vi.fn(() => isAudioLinked.value),
    }
    // widgetIds/nodeLocatorId derive from canvasStore.rootGraphId
    // (currentGraph.rootGraph.id), so this test needs a minimal root graph.
    // Scoped to this test only; beforeEach resets currentGraph to null.
    const fakeRootGraph: Record<string, unknown> = {
      id: 'graph-test',
      getNodeById: () => mockData.mockLgraphNode,
      subgraphs: new Map(),
    }
    fakeRootGraph.rootGraph = fakeRootGraph
    useCanvasStore().currentGraph = fromAny(fakeRootGraph)
    const widgetValueStore = useWidgetValueStore()
    widgetValueStore.registerWidget(
      widgetId('graph-test', mockNodeData.id, 'audio'),
      { type: 'combo', value: '', options: {} },
    )
    widgetValueStore.registerWidget(
      widgetId('graph-test', mockNodeData.id, 'audioUI'),
      { type: 'audioUI', value: '', options: {} },
    )

    renderLGraphNode({
      nodeData: {
        ...mockNodeData,
        // graphId must match the root graph id, or locatorIdFromState treats
        // it as a (non-UUID) subgraph id and resolves no lgraphNode.
        graphId: 'graph-test',
        type: 'LoadAudio',
      },
    })

    expect(screen.getByTestId('node-widgets')).not.toHaveTextContent('audioUI')

    isAudioLinked.value = false
    await nextTick()

    expect(screen.getByTestId('node-widgets')).toHaveTextContent('audioUI')
  })

  it('updates the ring and footer as a missing model gains and clears an unrelated error', async () => {
    showMockRootGraph()
    const errors = useExecutionErrorStore()
    const models = useMissingModelStore()
    models.setMissingModels(mockRootGraphId, [
      {
        nodeId: createNodeExecutionId([mockNodeData.id]),
        nodeType: 'TestNode',
        widgetName: 'ckpt_name',
        name: 'missing.safetensors',
        directory: 'checkpoints',
        isAssetSupported: false,
        isMissing: true,
      },
    ])
    useSettingStore().settingValues['Comfy.ErrorSystem.ShowMissingModels'] =
      true
    renderLGraphNode({ nodeData: mockNodeData })

    expect(screen.getByTestId('node-inner-wrapper')).toHaveClass('ring-warning')
    expect(screen.getByRole('button', { name: 'Issues' })).toBeInTheDocument()

    errors.recordNodeErrors(mockRootGraphId, {
      [mockNodeData.id]: nodeError([
        validationError('required_input_missing', 'positive'),
      ]),
    })
    await nextTick()

    expect(screen.getByTestId('node-inner-wrapper')).toHaveClass(
      'ring-destructive',
    )
    expect(screen.getByRole('button', { name: 'Error' })).toBeInTheDocument()

    errors.recordNodeErrors(mockRootGraphId, null)
    await nextTick()
    expect(screen.getByRole('button', { name: 'Issues' })).toBeInTheDocument()

    models.setMissingModels(mockRootGraphId, [])
    await nextTick()
    expect(screen.getByTestId('node-inner-wrapper')).not.toHaveClass('ring-4')
    expect(
      screen.queryByRole('button', { name: 'Issues' }),
    ).not.toBeInTheDocument()
  })

  describe('header missing-resources icon', () => {
    const missingResourcesIcon = () =>
      screen.queryByRole('img', { name: 'Missing resources' })

    const issuesTabEnabled = ref(false)

    function setIssuesTabEnabled(enabled: boolean) {
      issuesTabEnabled.value = enabled
      vi.mocked(useSettingStore().get).mockImplementation((key) => {
        if (key === 'Comfy.RightSidePanel.ShowErrorsTab')
          return issuesTabEnabled.value
        if (key === 'Comfy.Node.AlwaysShowAdvancedWidgets') return false
        if (key === 'Comfy.Node.Opacity') return 1
      })
    }

    function markModelMissing() {
      useSettingStore().settingValues['Comfy.ErrorSystem.ShowMissingModels'] =
        true
      showMockRootGraph()
      useMissingModelStore().setMissingModels(mockRootGraphId, [
        {
          nodeId: createNodeExecutionId([mockNodeData.id]),
          nodeType: 'TestNode',
          widgetName: 'ckpt_name',
          name: 'missing.safetensors',
          directory: 'checkpoints',
          isAssetSupported: false,
          isMissing: true,
        },
      ])
    }

    function recordValidationError() {
      showMockRootGraph()
      useExecutionErrorStore().recordNodeErrors(mockRootGraphId, {
        [mockNodeData.id]: nodeError([
          validationError('required_input_missing', 'positive'),
        ]),
      })
    }

    function renderWithHeader() {
      render(LGraphNode, {
        props: { nodeData: mockNodeData },
        global: {
          plugins: [getActivePinia()!, i18n],
          stubs: {
            NodeSlots: true,
            NodeWidgets: true,
            NodeContent: true,
            SlotConnectionDot: true,
          },
        },
      })
    }

    it('shows for a node with a missing model while the Issues tab is off', () => {
      setIssuesTabEnabled(false)
      markModelMissing()
      renderWithHeader()

      expect(missingResourcesIcon()).toBeInTheDocument()
    })

    it('hides for a node with a missing model while the Issues tab is on', () => {
      setIssuesTabEnabled(true)
      markModelMissing()
      renderWithHeader()

      expect(missingResourcesIcon()).not.toBeInTheDocument()
    })

    it('hides on a mounted node once the Issues tab is turned on', async () => {
      setIssuesTabEnabled(false)
      markModelMissing()
      renderWithHeader()
      expect(missingResourcesIcon()).toBeInTheDocument()

      issuesTabEnabled.value = true
      await nextTick()

      expect(missingResourcesIcon()).not.toBeInTheDocument()
    })

    it('hides for a node with a validation error while the Issues tab is off', () => {
      setIssuesTabEnabled(false)
      recordValidationError()
      renderWithHeader()

      expect(missingResourcesIcon()).not.toBeInTheDocument()
    })

    it('hides for a node without issues while the Issues tab is off', () => {
      setIssuesTabEnabled(false)
      renderWithHeader()

      expect(missingResourcesIcon()).not.toBeInTheDocument()
    })
  })

  it('should widen the selection outline rounding when the node has an error', () => {
    selectMockNode()
    useExecutionErrorStore().recordNodeErrors(mockRootGraphId, {
      [mockNodeData.id]: nodeError([
        validationError('required_input_missing', 'positive'),
      ]),
    })

    renderLGraphNode({ nodeData: mockNodeData })

    const overlay = screen.getByTestId('node-state-outline-overlay')
    expect(overlay).toHaveClass('rounded-[calc(var(--node-radius)+7px)]')
    expect(overlay).not.toHaveClass('rounded-[calc(var(--node-radius)+3px)]')
  })

  it('should apply the bypass overlay when the node is bypassed', () => {
    renderLGraphNode({
      nodeData: { ...mockNodeData, mode: LGraphEventMode.BYPASS },
    })

    const wrapper = screen.getByTestId('node-inner-wrapper')
    expect(wrapper).toHaveClass('before:bg-bypass/60')
  })

  it('should apply the muted overlay when the node is muted', () => {
    renderLGraphNode({
      nodeData: { ...mockNodeData, mode: LGraphEventMode.NEVER },
    })

    const wrapper = screen.getByTestId('node-inner-wrapper')
    expect(wrapper).toHaveClass('before:rounded-(--node-radius)')
    expect(wrapper).not.toHaveClass('before:bg-bypass/60')
  })

  it.for([
    {
      label: 'normal',
      mode: LGraphEventMode.ALWAYS,
      expectedOpacity: '0.6',
      expectedModeAttribute: null,
    },
    {
      label: 'muted',
      mode: LGraphEventMode.NEVER,
      expectedOpacity: '0.3',
      expectedModeAttribute: 'muted',
    },
    {
      label: 'bypassed',
      mode: LGraphEventMode.BYPASS,
      expectedOpacity: '0.3',
      expectedModeAttribute: 'bypass',
    },
  ])(
    'composes global opacity with the $label node mode',
    ({ mode, expectedOpacity, expectedModeAttribute }) => {
      vi.mocked(useSettingStore().get).mockImplementation((key) => {
        if (key === 'Comfy.RightSidePanel.ShowErrorsTab') return true
        if (key === 'Comfy.Node.AlwaysShowAdvancedWidgets') return false
        if (key === 'Comfy.Node.Opacity') return 0.6
      })

      const { container } = renderLGraphNode({
        nodeData: { ...mockNodeData, mode },
      })

      const root = getNodeRoot(container)
      expect(root.style.opacity).toBe(expectedOpacity)
      expect(root.getAttribute('data-mode')).toBe(expectedModeAttribute)
      expect(root).toHaveAttribute('data-translucent', 'true')
    },
  )

  it('treats default node opacity as opaque despite the compositing cap', () => {
    const { container } = renderLGraphNode({ nodeData: mockNodeData })
    const root = getNodeRoot(container)
    expect(root.style.opacity).toBe('0.999')
    expect(root).not.toHaveAttribute('data-translucent')
  })

  it('drops the height var while collapsed and restores the size on expand', async () => {
    const { container, rerender } = renderLGraphNode({
      nodeData: { ...mockNodeData, flags: { collapsed: false } },
    })
    const root = getNodeRoot(container)
    expect(root.style.getPropertyValue('--node-height')).toBe('130px')

    await rerender({
      nodeData: { ...mockNodeData, flags: { collapsed: true } },
    })
    expect(root.style.getPropertyValue('--node-height')).toBe('')

    await rerender({
      nodeData: { ...mockNodeData, flags: { collapsed: false } },
    })
    expect(root.style.getPropertyValue('--node-height')).toBe('130px')
  })

  it('should initialize height CSS vars for expanded nodes', () => {
    const { container } = renderLGraphNode({
      nodeData: {
        ...mockNodeData,
        flags: { collapsed: false },
      },
    })
    const root = getNodeRoot(container)

    expect(root.style.getPropertyValue('--node-height')).toBe('130px')
    expect(root.style.getPropertyValue('--node-height-x')).toBe('')
  })

  it('should hide advanced footer button while the node is collapsed', () => {
    mockData.mockLgraphNode = {
      ...baseLgraphNodeMock,
      widgets: [
        { name: 'advancedWidget', type: 'number', options: { advanced: true } },
      ],
    }
    renderLGraphNode({
      nodeData: {
        ...mockNodeData,
        flags: { collapsed: true },
      },
    })

    expect(
      screen.queryByRole('button', { name: /show advanced/i }),
    ).not.toBeInTheDocument()
  })

  it('ignores widgets advanced only on another surface', () => {
    mockData.mockLgraphNode = { ...baseLgraphNodeMock }
    const rootGraph: Record<string, unknown> = {
      id: 'graph-test',
      getNodeById: () => mockData.mockLgraphNode,
      subgraphs: new Map(),
    }
    rootGraph.rootGraph = rootGraph
    useCanvasStore().currentGraph = fromAny(rootGraph)

    const store = useWidgetValueStore()
    const id = widgetId('graph-test', mockNodeData.id, 'canvasAdvanced')
    store.registerWidget(id, { type: 'number', value: 0, options: {} })
    const visibility = store.getWidgetVisibility(id)
    expect(visibility).toBeDefined()
    if (visibility) {
      visibility.surfaces.canvas = 'advanced'
      visibility.surfaces.vueNode = 'shown'
    }

    renderLGraphNode({ nodeData: mockNodeData })

    expect(
      screen.queryByRole('button', { name: /show advanced/i }),
    ).not.toBeInTheDocument()
  })

  it('should show error-only footer for collapsed nodes with advanced widgets', () => {
    mockData.mockLgraphNode = {
      ...baseLgraphNodeMock,
      widgets: [
        { name: 'advancedWidget', type: 'number', options: { advanced: true } },
      ],
    }
    showMockRootGraph()
    useExecutionErrorStore().recordNodeErrors(mockRootGraphId, {
      [mockNodeData.id]: nodeError([
        validationError('required_input_missing', 'positive'),
      ]),
    })
    renderLGraphNode({
      nodeData: {
        ...mockNodeData,
        flags: { collapsed: true },
      },
    })

    expect(screen.getByRole('button', { name: 'Error' })).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /show advanced/i }),
    ).not.toBeInTheDocument()
  })

  describe('Reroute node sizing', () => {
    it('should not enforce minimum width for reroute nodes', () => {
      const { container: rerouteContainer } = renderLGraphNode({
        nodeData: mockRerouteNodeData,
      })
      const { container: regularContainer } = renderLGraphNode({
        nodeData: mockNodeData,
      })

      const rerouteRoot = getNodeRoot(rerouteContainer)
      const regularRoot = getNodeRoot(regularContainer)

      const rerouteHasMinWidth = [...rerouteRoot.classList].some((c) =>
        c.startsWith('min-w-'),
      )
      const regularHasMinWidth = [...regularRoot.classList].some((c) =>
        c.startsWith('min-w-'),
      )

      expect(rerouteHasMinWidth).toBe(false)
      expect(regularHasMinWidth).toBe(true)
    })

    it('uses the litegraph computed width as the minimum width', () => {
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        computeSize: (): [number, number] => [162.4, 26],
      }
      const { container } = renderLGraphNode({ nodeData: mockNodeData })

      expect(
        getNodeRoot(container).style.getPropertyValue('--min-node-width'),
      ).toBe('163px')
    })

    it.for(['label', 'localized_name'] as const)(
      'recomputes the minimum width when a slot %s changes',
      async (field) => {
        let measuredWidth = 180
        mockData.mockLgraphNode = {
          ...baseLgraphNodeMock,
          computeSize: (): [number, number] => [measuredWidth, 26],
        }
        const output: INodeOutputSlot = {
          name: 'out',
          type: 'IMAGE',
          links: [],
          boundingRect: [0, 0, 0, 0],
        }
        const { container, rerender } = renderLGraphNode({
          nodeData: { ...mockNodeData, outputs: [output] },
        })
        const minWidth = () =>
          getNodeRoot(container).style.getPropertyValue('--min-node-width')
        expect(minWidth()).toBe('180px')

        measuredWidth = 330
        await rerender({
          nodeData: {
            ...mockNodeData,
            outputs: [{ ...output, [field]: 'a much longer output label' }],
          },
        })

        expect(minWidth()).toBe('330px')
      },
    )

    it('measures the minimum width once a node loaded collapsed is expanded', async () => {
      let collapsed = true
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        computeSize: (): [number, number] => [collapsed ? 210 : 254, 26],
      }
      const { container, rerender } = renderLGraphNode({
        nodeData: { ...mockNodeData, flags: { collapsed: true } },
      })

      collapsed = false
      await rerender({
        nodeData: { ...mockNodeData, flags: { collapsed: false } },
      })

      expect(
        getNodeRoot(container).style.getPropertyValue('--min-node-width'),
      ).toBe('254px')
    })

    it('recomputes the minimum width when widget visibility changes', async () => {
      const rootGraph: Record<string, unknown> = {
        id: 'graph-test',
        getNodeById: () => mockData.mockLgraphNode,
        subgraphs: new Map(),
      }
      rootGraph.rootGraph = rootGraph
      useCanvasStore().currentGraph = fromAny(rootGraph)

      const store = useWidgetValueStore()
      const id = widgetId('graph-test', mockNodeData.id, 'longLabel')
      store.registerWidget(id, { type: 'number', value: 0, options: {} })
      const visibility = store.getWidgetVisibility(id)!
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        computeSize: (): [number, number] => [
          visibility.suppression.byExtension ? 140 : 310,
          26,
        ],
      }
      const { container } = renderLGraphNode({
        nodeData: { ...mockNodeData, graphId: 'graph-test' },
      })
      const minWidth = () =>
        getNodeRoot(container).style.getPropertyValue('--min-node-width')
      expect(minWidth()).toBe('310px')

      visibility.suppression.byExtension = true
      await nextTick()

      expect(minWidth()).toBe('140px')
    })

    it('should use fixed height for reroute nodes', () => {
      const { container } = renderLGraphNode({
        nodeData: mockRerouteNodeData,
      })
      const root = getNodeRoot(container)
      const hasFixedHeight = [...root.classList].some((c) => c.startsWith('h-'))
      expect(hasFixedHeight).toBe(true)
    })

    it('should not render resize handle for reroute nodes', () => {
      const { container } = renderLGraphNode({
        nodeData: mockRerouteNodeData,
      })
      // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
      expect(container.querySelector('[role="button"][aria-label]')).toBeNull()
    })

    it('should render resize handle for regular nodes', () => {
      const { container } = renderLGraphNode({ nodeData: mockNodeData })
      expect(
        // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
        container.querySelector('[role="button"][aria-label]'),
      ).not.toBeNull()
    })
  })

  describe('resize contract', () => {
    function offeredResizeContract(nodeData: NodeState) {
      const { container } = renderLGraphNode({ nodeData })
      const offer = vi.mocked(useMountedNodeSize).mock.lastCall?.[3]
      assert.exists(offer)
      return offer(getNodeRoot(container))
    }

    it('offers a resize contract that stores a drawn size without its title band', () => {
      const contract = offeredResizeContract(mockNodeData)

      expect(contract?.requestedSize({ width: 300, height: 200 })).toEqual({
        width: 300,
        height: 170,
      })
    })

    it('measures its minimum height in graph units at the current zoom', () => {
      vi.mocked(useTransformState).mockReturnValue(
        fromPartial({ camera: { x: 0, y: 0, z: 2 } }),
      )
      const { container } = renderLGraphNode({ nodeData: mockNodeData })
      const root = getNodeRoot(container)
      root.getBoundingClientRect = () => new DOMRect(0, 0, 0, 300)
      const contract = vi.mocked(useMountedNodeSize).mock.lastCall?.[3](root)

      expect(contract?.minAt(400).height).toBe(150)
    })

    it.for<{ name: string; nodeData: NodeState }>([
      { name: 'a reroute', nodeData: mockRerouteNodeData },
      {
        name: 'collapsed',
        nodeData: { ...mockNodeData, flags: { collapsed: true } },
      },
      {
        name: 'pinned',
        nodeData: { ...mockNodeData, flags: { pinned: true } },
      },
      {
        name: 'declared not resizable',
        nodeData: { ...mockNodeData, resizable: false },
      },
    ])('offers no resize contract while the node is $name', ({ nodeData }) => {
      expect(offeredResizeContract(nodeData)).toBeUndefined()
    })
  })

  describe('handleDrop', () => {
    it('clears the native file target when another handler already consumed the drop', async () => {
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        onDragOver: vi.fn(),
      }
      app.dragOverNode = {
        id: toNodeId('previous-node'),
        onDragDrop: vi.fn(() => false),
      }
      const { container } = renderLGraphNode({ nodeData: mockNodeData })
      const event = new Event('drop', { bubbles: true, cancelable: true })
      event.preventDefault()

      await fireEvent(getNodeRoot(container), event)

      expect(app.dragOverNode).toBeNull()
    })

    it('should set app.dragOverNode and let event bubble', async () => {
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        onDragOver: vi.fn(),
      }

      const { container } = renderLGraphNode({ nodeData: mockNodeData })
      const nodeEl = getNodeRoot(container)
      // oxlint-disable-next-line testing-library/no-node-access
      const parent = nodeEl.parentElement!

      const parentListener = vi.fn()
      expect(parent).not.toBeNull()
      parent.addEventListener('drop', parentListener)

      nodeEl.dispatchEvent(
        new Event('drop', { bubbles: true, cancelable: true }),
      )

      expect(parentListener).toHaveBeenCalled()
      expect(app.dragOverNode).toBe(mockData.mockLgraphNode)
    })
  })
})

describe('LGraphNode after a node is attached under its id', () => {
  it('reads the node attached under its id', async () => {
    LiteGraph.registerNodeType('OutputNode', class extends GraphNode {})
    const graph = new LGraph()
    const node = LiteGraph.createNode('OutputNode')
    assert.exists(node)
    node.hideOutputImages = true
    graph.add(node)
    vi.mocked(getNodeByLocatorId).mockImplementation((_root, locatorId) =>
      graph.getNodeById(toNodeId(locatorId)),
    )
    useCanvasStore().currentGraph = graph
    const nodeData = useNodeDataStore().getNode(graph.id, node.id)
    assert.exists(nodeData)
    seedNodeOutputs([{ filename: 'output.png', type: 'output' }])
    renderLGraphNode({ nodeData })
    expect(screen.queryAllByTestId('node-content')).toHaveLength(0)

    graph.remove(node)
    const replacement = LiteGraph.createNode('OutputNode')
    assert.exists(replacement)
    replacement.id = node.id
    replacement.hideOutputImages = false
    graph.add(replacement)
    await nextTick()

    expect(screen.queryAllByTestId('node-content')).toHaveLength(1)
  })
})
