import type { GraphScope } from '@comfyorg/graph-model/graphScopeId'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { GroupId } from '@comfyorg/graph-model/groupId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'
import type {
  ISerialisedNode,
  SerialisableGraph,
} from '@comfyorg/graph-model/serialisation'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { assert, beforeEach, describe, expect, it } from 'vitest'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { useLinkStore } from '@/stores/linkStore'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { usePreviewExposureStore } from '@/stores/previewExposureStore'
import { useRerouteStore } from '@/stores/rerouteStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

import { createTestSubgraphData } from './subgraph/__fixtures__/subgraphHelpers'

const BAD_ID = '11111111-1111-4111-8111-111111111111'
const GOOD_ID = '22222222-2222-4222-8222-222222222222'
const NESTED_DEFINITION_ID = '33333333-3333-4333-8333-333333333333'

class GoodNode extends LGraphNode {
  constructor() {
    super('good')
    this.addInput('in', '*')
    this.addOutput('out', '*')
    this.addWidget('number', 'seed', 0, () => {})
  }
}

class ThrowingNode extends LGraphNode {
  constructor() {
    super('throwing')
    this.addInput('in', '*')
    this.addOutput('out', '*')
    this.addWidget('number', 'seed', 0, () => {})
  }

  override onConfigure(): void {
    throw new Error('onConfigure exploded')
  }
}

beforeEach(() => {
  layoutStore.resetForTests()
  LiteGraph.registerNodeType('test/good', GoodNode)
  LiteGraph.registerNodeType('test/throwing', ThrowingNode)
})

function serializedNode(id: number, type: string): ISerialisedNode {
  return {
    id,
    type,
    pos: [id * 100, 0],
    size: [140, 60],
    flags: {},
    order: 0,
    mode: 0,
    inputs: [{ name: 'in', type: '*', link: null }],
    outputs: [{ name: 'out', type: '*', links: [] }],
    properties: {},
    widgets_values: [id],
  }
}

const LINK_ID_A_COMPLETED_LOAD_DISCARDS_THE_REROUTE_FOR = 999

const workflowWithMiddleNode = (type: string) =>
  ({
    id: BAD_ID,
    version: 1,
    revision: 0,
    state: { lastNodeId: 3, lastLinkId: 1, lastGroupId: 1, lastRerouteId: 1 },
    nodes: [
      serializedNode(1, 'test/good'),
      serializedNode(2, type),
      serializedNode(3, 'test/good'),
    ],
    links: [
      {
        id: 1,
        origin_id: 1,
        origin_slot: 0,
        target_id: 3,
        target_slot: 0,
        type: '*',
      },
    ],
    reroutes: [
      {
        id: 1,
        pos: [50, 50],
        linkIds: [LINK_ID_A_COMPLETED_LOAD_DISCARDS_THE_REROUTE_FOR],
      },
    ],
    groups: [{ id: 1, title: 'bad group', bounding: [0, 0, 10, 10] }],
    extensionData: { source: 'workflow-that-failed' },
    extra: {},
  }) satisfies SerialisableGraph & {
    extensionData: { source: string }
  }

const failingWorkflow = () => workflowWithMiddleNode('test/throwing')
const sameWorkflowThatLoads = () => workflowWithMiddleNode('test/good')
function workflowThatFailsAfterGroups(): SerialisableGraph {
  const workflow = sameWorkflowThatLoads()
  return {
    ...workflow,
    links: workflow.links.map((link) => ({ ...link, parentId: 1 })),
    reroutes: [{ id: 1, pos: [50, 50], linkIds: [1] }],
  }
}

const failingNestedWorkflow = (): SerialisableGraph => ({
  id: BAD_ID,
  version: 1,
  revision: 0,
  state: { lastNodeId: 3, lastLinkId: 0, lastGroupId: 0, lastRerouteId: 0 },
  nodes: [],
  links: [],
  definitions: {
    subgraphs: [
      createTestSubgraphData({
        id: NESTED_DEFINITION_ID,
        name: 'definition that fails to configure',
        state: {
          lastNodeId: 3,
          lastLinkId: 1,
          lastGroupId: 0,
          lastRerouteId: 1,
        },
        nodes: [
          serializedNode(2, 'test/good'),
          serializedNode(3, 'test/throwing'),
        ],
        links: [
          {
            id: 1,
            origin_id: 2,
            origin_slot: 0,
            target_id: 3,
            target_slot: 0,
            type: '*',
          },
        ],
        reroutes: [{ id: 1, pos: [50, 50], linkIds: [1] }],
      }),
    ],
  },
  extra: {},
})

const unrelatedWorkflow = (): SerialisableGraph => ({
  id: GOOD_ID,
  version: 1,
  revision: 0,
  state: { lastNodeId: 2, lastLinkId: 1, lastGroupId: 1, lastRerouteId: 1 },
  nodes: [serializedNode(1, 'test/good'), serializedNode(2, 'test/good')],
  links: [
    {
      id: 1,
      origin_id: 1,
      origin_slot: 0,
      target_id: 2,
      target_slot: 0,
      type: '*',
    },
  ],
  reroutes: [],
  groups: [{ id: 1, title: 'good group', bounding: [0, 0, 10, 10] }],
  extra: {},
})

function graphAfterFailedConfigure(
  data: SerialisableGraph = failingWorkflow(),
) {
  const graph = new LGraph()
  expect(() => graph.configure(data)).toThrow('onConfigure exploded')
  return graph
}

function graphAfterLateFailedConfigure() {
  const graph = new LGraph()
  graph.onConfigure = () => {
    throw new Error('graph configure exploded')
  }
  expect(() => graph.configure(workflowThatFailsAfterGroups())).toThrow(
    'graph configure exploded',
  )
  graph.onConfigure = undefined
  return graph
}

function storeOwnership(
  scope: GraphScope,
  nodeIds: NodeId[],
  rerouteIds: RerouteId[],
  groupIds: GroupId[],
) {
  return {
    nodes: useNodeDataStore()
      .getGraphNodesFor(scope.rootGraphId, scope.owningGraphId)
      .map((node) => node.id),
    links: [...useLinkStore().graphTopologies(scope)].map((link) => link.id),
    reroutes: rerouteIds.filter((id) =>
      useRerouteStore().getReroute(scope, id),
    ),
    nodeLayouts: nodeIds.filter((id) =>
      layoutStore.getNodeLayout(scope.rootGraphId, id),
    ),
    rerouteLayouts: rerouteIds.filter((id) =>
      layoutStore.getRerouteLayout(scope.rootGraphId, id),
    ),
    groupLayouts: groupIds.filter((id) =>
      layoutStore.getGroupLayout(scope.rootGraphId, id),
    ),
    widgets: nodeIds.flatMap((id) =>
      useWidgetValueStore().getNodeWidgetIds(scope.rootGraphId, id),
    ),
  }
}

describe('LGraph.configure that throws partway through', () => {
  it('keeps every node it created, including the one that threw', () => {
    const graph = graphAfterFailedConfigure()

    expect(graph.nodes.map((node) => node.type)).toEqual([
      'test/good',
      'test/throwing',
      'test/good',
    ])
    expect(graph.links.size).toBe(1)
  })

  it('keeps a reroute that a completed load would have discarded', () => {
    const completed = new LGraph()
    completed.configure(sameWorkflowThatLoads())
    expect(completed.reroutes.size).toBe(0)
    expect(completed._groups).toHaveLength(1)

    const failed = graphAfterFailedConfigure()

    expect(failed.reroutes.size).toBe(1)
    expect(failed._groups).toHaveLength(0)
  })

  it('never runs the graph-level onConfigure callback', () => {
    const graph = new LGraph()
    let onConfigureCalls = 0
    graph.onConfigure = () => {
      onConfigureCalls++
    }

    expect(() => graph.configure(failingWorkflow())).toThrow()

    expect(onConfigureCalls).toBe(0)
  })

  it('LEAK: tells `configured` listeners the load finished', () => {
    const graph = new LGraph()
    let configuredEvents = 0
    graph.events.addEventListener('configured', () => {
      configuredEvents++
    })

    expect(() => graph.configure(failingWorkflow())).toThrow()

    expect(
      configuredEvents,
      '`configured` is dispatched from the `finally` block and LGraphEventMap has no failure event',
    ).toBe(1)
  })

  it('releases a nested definition that fails on an otherwise empty graph', () => {
    const graph = new LGraph()
    const created: string[] = []
    graph.events.addEventListener('subgraph-created', (event) => {
      created.push(event.detail.subgraph.id)
    })

    expect(() => graph.configure(failingNestedWorkflow())).toThrow()

    expect(created).toEqual([NESTED_DEFINITION_ID])
    expect(graph.subgraphs.has(NESTED_DEFINITION_ID)).toBe(false)
    expect(graph.empty).toBe(true)
  })
})

describe('a workflow loaded after a failed load, on the same graph', () => {
  it('serialises identically to the same workflow on a fresh graph', () => {
    const reused = graphAfterFailedConfigure()
    reused.configure(unrelatedWorkflow())
    const reusedSerialized = reused.serialize()

    reused.clear()

    const fresh = new LGraph()
    fresh.configure(unrelatedWorkflow())

    expect(reusedSerialized).toEqual(fresh.serialize())
  })

  it('clears every root-owned store entry before loading the next workflow', () => {
    const graph = graphAfterLateFailedConfigure()
    const scope = graphScopeOf(graph)
    const nodeIds = graph.nodes.map((node) => node.id)
    const linkIds = [...graph.links.keys()]
    const rerouteIds = [...graph.reroutes.keys()]
    const groupIds = graph._groups.map((group) => group.id)
    const widgetIds = nodeIds.map((id) => widgetId(BAD_ID, id, 'seed'))
    const hostLocator = `${BAD_ID}:1`
    const previewStore = usePreviewExposureStore()
    previewStore.addExposure(BAD_ID, hostLocator, {
      sourceNodeId: 1,
      sourcePreviewName: 'preview',
    })

    expect(storeOwnership(scope, nodeIds, rerouteIds, groupIds)).toEqual({
      nodes: nodeIds,
      links: linkIds,
      reroutes: rerouteIds,
      nodeLayouts: nodeIds,
      rerouteLayouts: rerouteIds,
      groupLayouts: groupIds,
      widgets: widgetIds,
    })
    expect(previewStore.getExposures(BAD_ID, hostLocator)).toHaveLength(1)

    graph.configure(unrelatedWorkflow())

    expect(storeOwnership(scope, nodeIds, rerouteIds, groupIds)).toEqual({
      nodes: [],
      links: [],
      reroutes: [],
      nodeLayouts: [],
      rerouteLayouts: [],
      groupLayouts: [],
      widgets: [],
    })
    expect(previewStore.getExposures(BAD_ID, hostLocator)).toEqual([])
    expect(graph.id).toBe(GOOD_ID)
  })

  it('clears nested-owner state before loading the next workflow', () => {
    const nested = new LGraph()
    let failedDefinition: LGraph | undefined
    nested.events.addEventListener('subgraph-created', (event) => {
      failedDefinition = event.detail.subgraph
    })
    expect(() => nested.configure(failingNestedWorkflow())).toThrow(
      'onConfigure exploded',
    )
    assert.exists(failedDefinition, 'Expected failed subgraph definition')

    const scope = graphScopeOf(failedDefinition)
    const nodeIds = failedDefinition.nodes.map((node) => node.id)
    const linkIds = [...useLinkStore().graphTopologies(scope)].map(
      (link) => link.id,
    )
    const rerouteIds = [...failedDefinition.reroutes.keys()]
    const widgetIds = nodeIds.flatMap((id) =>
      useWidgetValueStore().getNodeWidgetIds(BAD_ID, id),
    )

    expect(storeOwnership(scope, nodeIds, rerouteIds, [])).toEqual({
      nodes: [],
      links: [],
      reroutes: [],
      nodeLayouts: [],
      rerouteLayouts: [],
      groupLayouts: [],
      widgets: [],
    })
    expect(linkIds).toEqual([])
    expect(widgetIds).toEqual([])

    nested.configure(unrelatedWorkflow())

    expect(storeOwnership(scope, nodeIds, rerouteIds, [])).toEqual({
      nodes: [],
      links: [],
      reroutes: [],
      nodeLayouts: [],
      rerouteLayouts: [],
      groupLayouts: [],
      widgets: [],
    })
    expect(nested.subgraphs.has(NESTED_DEFINITION_ID)).toBe(false)
  })

  it('does not retain unrecognised top-level workflow keys', () => {
    const graph = graphAfterFailedConfigure()
    graph.configure(unrelatedWorkflow())

    expect(Reflect.get(graph, 'extensionData')).toBeUndefined()
    expect(Reflect.get(new LGraph(), 'extensionData')).toBeUndefined()
  })
})
