import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type {
  ISerialisedNode,
  SerialisableGraph,
} from '@comfyorg/graph-model/serialisation'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { zComfyWorkflow1 } from '@comfyorg/graph-model/workflowSchema'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import { createCanvas } from '@/lib/litegraph/src/__fixtures__/canvasHarness'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import { app } from '@/scripts/app'
import { useDomWidgetStore } from '@/stores/domWidgetStore'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'
import { createUuidv4 } from '@/utils/uuid'
import type { UUID } from '@/utils/uuid'

vi.mock(import('@/scripts/app'))

vi.mock<unknown>(import('@/scripts/defaultGraph'), () => ({
  defaultGraph: {},
  blankGraph: {},
}))

vi.mock(import('@/services/dialogService'))

vi.mock(import('@/services/litegraphService'))

vi.mock<unknown>(
  import('@/renderer/core/thumbnail/useWorkflowThumbnail'), // oxlint-disable-line comfy/no-restricted-paths

  () => ({
    useWorkflowThumbnail: () => ({
      storeThumbnail: vi.fn(),
      getThumbnail: vi.fn(),
    }),
  }),
)

vi.mock(import('@comfyorg/telemetry'))

const PROBE_NODE_TYPE = 'test/insert-workflow-probe'

class InsertWorkflowProbeNode extends LGraphNode {
  constructor() {
    super('Insert Workflow Probe')
    this.addWidget('number', 'value', 0, () => {})
    this.addInput('in', 'number')
    this.addOutput('out', 'number')
  }
}

function serializedNode(id: number, widgetValue: number): ISerialisedNode {
  return {
    id,
    type: PROBE_NODE_TYPE,
    pos: [0, 0],
    size: [140, 80],
    flags: {},
    order: 0,
    mode: 0,
    inputs: [{ name: 'in', type: 'number', link: null }],
    outputs: [{ name: 'out', type: 'number', links: [] }],
    properties: {},
    widgets_values: [widgetValue],
  }
}

function graphJson(id: UUID, widgetValue: number): SerialisableGraph {
  return {
    id,
    revision: 0,
    version: 1,
    state: { lastGroupId: 0, lastNodeId: 2, lastLinkId: 0, lastRerouteId: 0 },
    config: {},
    nodes: [serializedNode(1, widgetValue), serializedNode(2, widgetValue)],
    links: [],
    groups: [],
    extra: {},
  }
}

function stubWorkflow(initialState: SerialisableGraph): ComfyWorkflow {
  const loaded = fromPartial<LoadedComfyWorkflow>({
    insertionState: zComfyWorkflow1.parse(initialState),
  })
  return fromPartial<ComfyWorkflow>({
    load: vi.fn().mockResolvedValue(loaded),
  })
}

function useDestination(graph: LGraph): void {
  const previous = app.canvas
  const canvas = createCanvas(graph)
  app.canvas = canvas
  onTestFinished(() => {
    app.canvas = previous
    canvas.unbindEvents()
    canvas.canvas.remove()
  })
}

beforeEach(() => {
  LiteGraph.registerNodeType(PROBE_NODE_TYPE, InsertWorkflowProbeNode)
  const canvasPrototype: {
    getContext(
      contextId: '2d',
      options?: CanvasRenderingContext2DSettings,
    ): CanvasRenderingContext2D | null
  } = HTMLCanvasElement.prototype
  vi.spyOn(canvasPrototype, 'getContext').mockReturnValue(
    createMockCanvasRenderingContext2D(),
  )
})

beforeEach(() => {
  vi.mocked(useWorkflowDraftStoreV2().saveDraft).mockImplementation(() => true)
  vi.mocked(useWorkflowDraftStoreV2().getDraft).mockReturnValue(null)
  vi.mocked(useWorkflowDraftStoreV2().removeDraft).mockImplementation(() => {})
  vi.mocked(useWorkflowDraftStoreV2().markDraftUsed).mockImplementation(
    () => {},
  )
  vi.mocked(useDomWidgetStore().clear).mockImplementation(() => {})
  vi.mocked(
    useSubgraphNavigationStore().saveCurrentViewport,
  ).mockImplementation(() => {})
})

describe('insertWorkflow scratch graph isolation', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('returns false without changing the destination when legacy migration is refused', async () => {
    const destination = new LGraph()
    useDestination(destination)
    const retained = new LGraphNode('Retained')
    destination.add(retained)
    app.canvas.selectItems([retained])
    const before = destination.serialize()
    const workflow = graphJson(createUuidv4(), 7)
    const legacy = workflow.nodes?.[0]
    assert(legacy)
    legacy.type = 'workflow>Unavailable'

    const result = await useWorkflowService().insertWorkflow(
      stubWorkflow(workflow),
    )

    expect(result).toBe(false)
    expect(destination.serialize()).toEqual(before)
    expect([...app.canvas.selectedItems]).toEqual([retained])
  })

  it('does not revert live widget edits when inserting a workflow with the same graph id', async () => {
    const workflowId = createUuidv4()
    const liveGraph = new LGraph(graphJson(workflowId, 7))
    useDestination(liveGraph)
    const liveWidget = liveGraph.getNodeById(toNodeId(1))?.widgets?.[0]
    assert.exists(liveWidget, 'probe node widget missing')
    liveWidget.value = 42

    await useWorkflowService().insertWorkflow(
      stubWorkflow(graphJson(workflowId, 7)),
    )

    expect(liveWidget.value).toBe(42)
  })

  it('does not change widget rows in the live graph bucket', async () => {
    const workflowId = createUuidv4()
    const liveGraph = new LGraph(graphJson(workflowId, 7))
    useDestination(liveGraph)
    const nodeToDelete = liveGraph.getNodeById(toNodeId(2))
    assert.exists(nodeToDelete, 'probe node missing')
    liveGraph.remove(nodeToDelete)
    const widgetStore = useWidgetValueStore()
    const liveWidgetId = widgetId(workflowId, toNodeId(1), 'value')
    const missingWidgetId = widgetId(workflowId, toNodeId(2), 'value')
    const liveWidgetState = widgetStore.getWidget(liveWidgetId)
    widgetStore.deleteWidget(missingWidgetId)
    expect(liveWidgetState).toBeDefined()
    expect(widgetStore.getWidget(missingWidgetId)).toBeUndefined()

    await useWorkflowService().insertWorkflow(
      stubWorkflow(graphJson(workflowId, 7)),
    )

    expect(widgetStore.getWidget(liveWidgetId)).toBe(liveWidgetState)
    expect(widgetStore.getWidget(missingWidgetId)).toBeUndefined()
  })

  it('positions inserted reroutes relative to the requested destination', async () => {
    const destination = new LGraph()
    useDestination(destination)
    const workflow = graphJson(createUuidv4(), 7)
    workflow.state.lastLinkId = 1
    workflow.state.lastRerouteId = 1
    workflow.links = [
      {
        id: 1,
        origin_id: 1,
        origin_slot: 0,
        target_id: 2,
        target_slot: 0,
        type: 'number',
        parentId: 1,
      },
    ]
    workflow.reroutes = [{ id: 1, pos: [320, 240], linkIds: [1] }]

    await useWorkflowService().insertWorkflow(stubWorkflow(workflow), {
      position: [100, 200],
    })

    expect(
      [...destination.reroutes.values()].map(({ pos }) => [...pos]),
    ).toEqual([[420, 440]])
  })
})

vi.mock(import('@vueuse/router'), async () => {
  const { ref } = await import('vue')
  return { useRouteHash: () => ref('') }
})
