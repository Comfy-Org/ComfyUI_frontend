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
import { fireEvent, render, screen, waitFor } from '@testing-library/vue'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref, shallowRef } from 'vue'
import type { PropType } from 'vue'
import type { ComponentProps } from 'vue-component-type-helpers'
import { createI18n } from 'vue-i18n'

import { useErrorHandling } from '@/composables/useErrorHandling'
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
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { nodeError, validationError } from '@/utils/__tests__/nodeErrorHelpers'
import { getNodeByLocatorId } from '@/utils/graphTraversalUtil'

type ResizeCallback = (
  result: ResizeCallbackPayload,
  element: HTMLElement,
) => void

const mockData = vi.hoisted(() => ({
  mockExecuting: false,
  mockProgress: undefined as number | undefined,
  mockLgraphNode: null as Record<string, unknown> | null,
  resizeCallback: null as ResizeCallback | null,
}))
const baseLgraphNodeMock = {
  hideOutputImages: false,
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
      dragOverNode: null,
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
      latestPreviewUrl: computed(() => ''),
      shouldShowPreviewImg: computed(() => false),
    })),
  }),
)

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
          props: ['media'],
          template:
            '<div data-testid="node-content">{{ media?.items?.map((item) => item.filename).join(",") }}</div>',
        },
        SlotConnectionDot: true,
      },
    },
  })
}
function seedNodeOutputs(images: ResultItem[]) {
  const outputs = useNodeOutputStore()
  outputs.nodeOutputs['test-node-123'] = { images }
  vi.mocked(outputs.getNodeOutputs).mockImplementation(
    () => outputs.nodeOutputs['test-node-123'],
  )
  return outputs
}

function createDragEvent(type: string, dataTransfer: DataTransfer): DragEvent {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', {
    configurable: true,
    value: dataTransfer,
  })
  return event as DragEvent
}

function createFileDataTransfer(): DataTransfer {
  const dataTransfer = new DataTransfer()
  dataTransfer.items.add(new File([''], 'test.png', { type: 'image/png' }))
  return dataTransfer
}

function createUriDataTransferWithBmpPlaceholder(): DataTransfer {
  const dataTransfer = new DataTransfer()
  dataTransfer.items.add(
    new File([''], 'placeholder.bmp', { type: 'image/bmp' }),
  )
  dataTransfer.setData('text/uri-list', 'https://example.com/image.png')
  return dataTransfer
}

function createRealBmpDataTransfer(): DataTransfer {
  const dataTransfer = new DataTransfer()
  dataTransfer.items.add(
    new File([new Uint8Array([0x42, 0x4d, 0x00, 0x00])], 'real.bmp', {
      type: 'image/bmp',
    }),
  )
  return dataTransfer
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
        mockData.mockLgraphNode ?? baseLgraphNodeMock,
      ),
    )
    mockData.mockExecuting = false
    mockData.mockProgress = undefined
    mockData.mockLgraphNode = null
    mockData.resizeCallback = null
    app.dragOverNode = null
    layoutStore.isDraggingVueNodes.value = false

    const canvasStore = useCanvasStore()
    canvasStore.selectedNodeIds.clear()
    canvasStore.currentGraph = null
    vi.mocked(useErrorHandling().toastErrorHandler).mockReset()
    const settingStore = useSettingStore()
    useNodeOutputStore().nodeOutputs = {}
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

    delete outputs.nodeOutputs['test-node-123']
    await nextTick()
    expect(getNodeRoot(container).style.getPropertyValue('--node-height')).toBe(
      '130px',
    )

    outputs.nodeOutputs['test-node-123'] = {
      images: [{ filename: 'output.png', type: 'output' }],
    }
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
    { hideOutputImages: undefined, previewCount: 0 },
    { hideOutputImages: true, previewCount: 0 },
    { hideOutputImages: false, previewCount: 1 },
  ])(
    'renders $previewCount default previews with hideOutputImages=$hideOutputImages',
    ({ hideOutputImages, previewCount }) => {
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        hideOutputImages,
        widgets: [{ name: 'custom_widget', type: 'custom' }],
        onDrawBackground: vi.fn(),
      }
      seedNodeOutputs([{ filename: 'comparison.png', type: 'temp' }])

      renderLGraphNode({ nodeData: mockNodeData })

      expect(screen.queryAllByTestId('node-content')).toHaveLength(previewCount)
    },
  )

  it('limits a generic image preview to the images output bucket', () => {
    const outputs = seedNodeOutputs([
      { filename: 'output.png', type: 'output' },
    ])
    outputs.nodeOutputs['test-node-123'] = {
      images: [{ filename: 'output.png', type: 'output' }],
      video: [{ filename: 'output.webm', type: 'output' }],
    }

    renderLGraphNode({ nodeData: mockNodeData })

    expect(screen.getByTestId('node-content')).toHaveTextContent(
      /^output\.png$/,
    )
  })

  it('keeps legacy video files without adding text outputs to the preview', () => {
    const outputs = seedNodeOutputs([])
    outputs.nodeOutputs['test-node-123'] = {
      text: ['Video saved'],
      images: [{ filename: 'output.mp4', type: 'output' }],
      animated: [true],
    }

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
      useNodeOutputStore().nodeOutputs[createNodeLocatorId(null, nodeId)] = {
        images: [{ filename: 'output.png', type: 'output' }],
      }

      renderLGraphNode({
        nodeData: { ...mockNodeData, id: nodeId, graphId: 'graph-test' },
      })

      expect(screen.getByTestId('node-content')).toHaveTextContent('output.png')
    },
  )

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

    it('should stop propagation when onDragDrop returns true', async () => {
      const onDragDrop = vi.fn().mockReturnValue(true)
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        id: mockNodeData.id,
        onDragDrop,
        onDragOver: vi.fn(() => true),
      }

      const { container, baseElement } = renderLGraphNode({
        nodeData: mockNodeData,
      })
      const root = getNodeRoot(container)
      const dataTransfer = createFileDataTransfer()
      const parentListener = vi.fn()
      baseElement.addEventListener('drop', parentListener)

      root.dispatchEvent(createDragEvent('dragover', dataTransfer))
      root.dispatchEvent(createDragEvent('drop', dataTransfer))

      expect(onDragDrop).toHaveBeenCalled()
      expect(parentListener).not.toHaveBeenCalled()
    })

    it('should let drops bubble when dragover rejects them', async () => {
      const onDragDrop = vi.fn().mockReturnValue(true)
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        id: mockNodeData.id,
        onDragDrop,
        onDragOver: vi.fn(() => false),
      }

      const { container, baseElement } = renderLGraphNode({
        nodeData: mockNodeData,
      })
      const root = getNodeRoot(container)
      const dataTransfer = createFileDataTransfer()
      const parentListener = vi.fn()
      baseElement.addEventListener('drop', parentListener)

      root.dispatchEvent(createDragEvent('dragover', dataTransfer))
      root.dispatchEvent(createDragEvent('drop', dataTransfer))

      expect(onDragDrop).not.toHaveBeenCalled()
      expect(parentListener).toHaveBeenCalled()
    })

    it('should allow URI drops with only bmp placeholders to bubble to parent handlers', async () => {
      const onDragDrop = vi.fn().mockReturnValue(true)
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        id: mockNodeData.id,
        onDragDrop,
        onDragOver: vi.fn(() => true),
      }

      const { container, baseElement } = renderLGraphNode({
        nodeData: mockNodeData,
      })
      const root = getNodeRoot(container)
      const dataTransfer = createUriDataTransferWithBmpPlaceholder()
      const parentListener = vi.fn()
      baseElement.addEventListener('drop', parentListener)

      root.dispatchEvent(createDragEvent('dragover', dataTransfer))
      root.dispatchEvent(createDragEvent('drop', dataTransfer))

      expect(onDragDrop).not.toHaveBeenCalled()
      expect(parentListener).toHaveBeenCalled()
      expect(app.dragOverNode).toBeNull()
    })

    it('should keep real bmp files on the node drop path', async () => {
      const onDragDrop = vi.fn().mockResolvedValue(true)
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        id: mockNodeData.id,
        onDragDrop,
        onDragOver: vi.fn(() => true),
      }

      const { container, baseElement } = renderLGraphNode({
        nodeData: mockNodeData,
      })
      const root = getNodeRoot(container)
      const dataTransfer = createRealBmpDataTransfer()
      const parentListener = vi.fn()
      baseElement.addEventListener('drop', parentListener)

      root.dispatchEvent(createDragEvent('dragover', dataTransfer))
      root.dispatchEvent(createDragEvent('drop', dataTransfer))

      await waitFor(() => expect(onDragDrop).toHaveBeenCalled())
      expect(parentListener).not.toHaveBeenCalled()
      expect(app.dragOverNode).toBeNull()
    })

    it('should not clear another node drag-over owner when it has no drop handler', () => {
      const ownerNode = {
        id: toNodeId('owner-node'),
        onDragDrop: vi.fn(),
      }
      app.dragOverNode = ownerNode
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        id: mockNodeData.id,
      }

      const { container, baseElement } = renderLGraphNode({
        nodeData: mockNodeData,
      })
      const root = getNodeRoot(container)
      const parentListener = vi.fn()
      baseElement.addEventListener('drop', parentListener)

      root.dispatchEvent(createDragEvent('drop', createFileDataTransfer()))

      expect(parentListener).toHaveBeenCalled()
      expect(app.dragOverNode).toBe(ownerNode)
    })

    it('should surface rejected node drops and clear drag-over state', async () => {
      const error = new Error('Upload failed')
      const onDragDrop = vi.fn().mockRejectedValue(error)
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        id: mockNodeData.id,
        onDragDrop,
        onDragOver: vi.fn(() => true),
      }

      const { container, baseElement } = renderLGraphNode({
        nodeData: mockNodeData,
      })
      const root = getNodeRoot(container)
      const dataTransfer = createFileDataTransfer()
      const parentListener = vi.fn()
      baseElement.addEventListener('drop', parentListener)

      root.dispatchEvent(createDragEvent('dragover', dataTransfer))
      root.dispatchEvent(createDragEvent('drop', dataTransfer))

      await waitFor(() =>
        expect(useErrorHandling().toastErrorHandler).toHaveBeenCalledWith(
          error,
        ),
      )
      expect(parentListener).not.toHaveBeenCalled()
      expect(app.dragOverNode).toBeNull()
    })

    it('should stop propagation when onDragDrop returns a promise', async () => {
      const onDragDrop = vi.fn().mockResolvedValue(true)
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        id: mockNodeData.id,
        onDragDrop,
        onDragOver: vi.fn(() => true),
      }

      const { container, baseElement } = renderLGraphNode({
        nodeData: mockNodeData,
      })
      const root = getNodeRoot(container)
      const dataTransfer = createFileDataTransfer()
      const parentListener = vi.fn()
      baseElement.addEventListener('drop', parentListener)

      root.dispatchEvent(createDragEvent('dragover', dataTransfer))
      root.dispatchEvent(createDragEvent('drop', dataTransfer))

      await waitFor(() => expect(onDragDrop).toHaveBeenCalled())
      expect(parentListener).not.toHaveBeenCalled()
    })

    it('should handle drop from a child element inside the node', async () => {
      const onDragDrop = vi.fn().mockResolvedValue(true)
      mockData.mockLgraphNode = {
        ...baseLgraphNodeMock,
        id: mockNodeData.id,
        onDragDrop,
        onDragOver: vi.fn(() => true),
      }

      const { baseElement } = renderLGraphNode({ nodeData: mockNodeData })
      const child = screen.getByTestId('node-inner-wrapper')
      const dataTransfer = createFileDataTransfer()
      const parentListener = vi.fn()
      baseElement.addEventListener('drop', parentListener)

      child.dispatchEvent(createDragEvent('dragover', dataTransfer))
      child.dispatchEvent(createDragEvent('drop', dataTransfer))

      await waitFor(() => expect(onDragDrop).toHaveBeenCalled())
      expect(parentListener).not.toHaveBeenCalled()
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
