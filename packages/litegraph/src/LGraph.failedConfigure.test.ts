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
import { layoutStore } from '@comfyorg/graph-state/layout/layoutStore'
import { useLinkStore } from '@comfyorg/graph-state/linkStore'
import { useNodeDataStore } from '@comfyorg/graph-state/nodeDataStore'
import { usePreviewExposureStore } from '@comfyorg/graph-state/previewExposureStore'
import { useRerouteStore } from '@comfyorg/graph-state/rerouteStore'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'
import { assert, beforeEach, describe, expect, it } from 'vitest'

import { LGraph, LGraphNode, LiteGraph } from './litegraph'
import { createTestSubgraphData } from './subgraph/__fixtures__/subgraphHelpers'

/**
 * Characterizes what a graph is left holding when `configure` throws partway
 * through, and whether any of it survives into the next workflow loaded on the
 * same instance.
 *
 * `LGraph.configure` wraps its body in `try`/`finally` with no `catch`: it has
 * no unwind path. A throw abandons the graph mid-population and propagates. The
 * question this file answers is not "does it unwind cleanly" — it does not —
 * but "is the damage contained to the graph that failed".
 *
 * The tests below record current `main` behavior, including the places where
 * it leaks. Assertions that pin a leak in place are marked LEAK and are a
 * description of today, not a statement that today is correct.
 *
 * Program context: invariant I3 (no ownership leak on failure); QA-2.
 */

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

/**
 * Three nodes, a link, a reroute and a group. The middle node's type decides
 * whether the load survives, so the same workflow can be loaded both ways and
 * the results compared. `extensionData` represents an extension-owned
 * top-level workflow key that `configure` does not know about.
 *
 * The reroute is deliberately one that a *completed* load discards because its
 * link does not exist. That makes it a marker for how far the load got.
 */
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
    reroutes: [{ id: 1, pos: [50, 50], linkIds: [999] }],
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

/** A failure inside a nested definition, before any root node is created. */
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

    // `configured` is dispatched from the `finally` block, so a failed load is
    // indistinguishable from a successful one to every listener. There is no
    // failure-carrying event on LGraphEventMap.
    expect(configuredEvents).toBe(1)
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

    // Release the reused graph's store entities before configuring a second
    // graph with the same workflow id: the dedicated stores are keyed by root
    // graph id, and two live graphs claiming the same id are a collision the
    // stores resolve by reminting (see ADR-CRDT-LAYOUT-crdt-layout-intent-and-local-measurement), which is not what this test
    // is about.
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
