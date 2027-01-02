import { mint } from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromAny } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import * as Y from 'yjs'

import { SUBGRAPH_INPUT_ID } from '@/lib/litegraph/src/constants'
import type {
  LGraph as LGraphType,
  Subgraph,
} from '@/lib/litegraph/src/litegraph'
import {
  LGraph,
  LGraphNode,
  LiteGraph,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
  enableSubgraphNodeCreation,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import { AgentCrdtProjection } from './agentCrdtProjection'
import { FollowerDoc } from './followerDoc'

const HOST_ID = 1
const SOURCE_ID = 7
const SINK_ID = 8
const OTHER_SOURCE_ID = 9
const OTHER_SINK_ID = 10
const ROOT_NODE_ID = 2
const ADDED_ID = 20
const DOC_LINK_ID = 30
const ROUTED_LINK_ID = 40

class InteriorSource extends LGraphNode {
  constructor() {
    super('interior-source')
    this.addOutput('value', 'INT')
    this.addOutput('other', 'INT')
  }
}

class InteriorSink extends LGraphNode {
  constructor() {
    super('interior-sink')
    this.addInput('value', 'INT')
    this.addInput('other', 'INT')
  }
}

const CATALOG: WidgetCatalog = { types: {} }

interface WorkflowOptions {
  docLink?: boolean
  /** A document link with the routed link's id but other endpoints. */
  collidingDocLink?: boolean
  /** A document link with the routed link's id on the same nodes, slot 0. */
  sameNodesDocLink?: boolean
  /** A root node holds the source's id, so the source gets another live id. */
  rootIdCollidesWithSource?: boolean
  /** The subgraph input feeds the sink's first input. */
  ioFeed?: boolean
  ioFeeds?: boolean
  inputsWithoutIds?: boolean
  secondDestination?: boolean
}

function workflow({
  docLink,
  collidingDocLink,
  sameNodesDocLink,
  rootIdCollidesWithSource,
  ioFeed,
  ioFeeds,
  inputsWithoutIds,
  secondDestination,
}: WorkflowOptions): WorkflowJSON {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({
    rootGraph: graph,
    ...(ioFeed && { inputs: [{ name: 'value', type: 'INT' }] }),
    ...(ioFeeds && {
      inputs: [
        { name: 'value', type: 'INT' },
        { name: 'other', type: 'INT' },
      ],
    }),
  })
  graph.subgraphs.set(subgraph.id, subgraph)
  const add = (type: string, id: number) => {
    const node = LiteGraph.createNode(type)!
    node.id = toNodeId(id)
    subgraph.add(node)
    return node
  }
  const source = add('interior-source', SOURCE_ID)
  const sink = add('interior-sink', SINK_ID)
  add('interior-source', OTHER_SOURCE_ID)
  const otherSink = add('interior-sink', OTHER_SINK_ID)
  if (ioFeed || ioFeeds)
    subgraph.inputNode.slots[0].connect(sink.inputs[0], sink)
  if (ioFeeds) subgraph.inputNode.slots[1].connect(sink.inputs[1], sink)
  if (secondDestination)
    subgraph.inputNode.slots[0].connect(otherSink.inputs[0], otherSink)
  if (docLink)
    source.connect(0, sink, 0, undefined, {
      requestedId: toLinkId(DOC_LINK_ID),
    })
  if (collidingDocLink)
    source.connect(0, otherSink, 0, undefined, {
      requestedId: toLinkId(ROUTED_LINK_ID),
    })
  if (sameNodesDocLink)
    source.connect(0, sink, 0, undefined, {
      requestedId: toLinkId(ROUTED_LINK_ID),
    })
  graph.add(createTestSubgraphNode(subgraph, { id: HOST_ID }))
  const rootNode = LiteGraph.createNode('interior-sink')!
  rootNode.id = toNodeId(ROOT_NODE_ID)
  graph.add(rootNode)
  const serialized = graph.serialize()
  if (inputsWithoutIds)
    for (const definition of serialized.definitions?.subgraphs ?? [])
      for (const input of definition.inputs ?? [])
        delete (input as { id?: string }).id
  if (rootIdCollidesWithSource) {
    const node = serialized.nodes.find((n) => n.id === ROOT_NODE_ID)
    if (node) node.id = SOURCE_ID
  }
  return fromAny<WorkflowJSON, unknown>(serialized)
}

function startFollower(options: WorkflowOptions = {}) {
  const graph = new LGraph()
  const disable = enableSubgraphNodeCreation(graph)
  const hostDoc = mint(workflow(options), CATALOG)
  const follower = new FollowerDoc()
  const adapter = new AgentCrdtProjection(() => graph)
  adapter.bind('workflow', follower)
  const update = Y.encodeStateAsUpdate(hostDoc)
  follower.applyRemoteUpdate(update)
  expect(
    adapter.applyFrame({ workflowId: 'workflow', seq: 1, update }),
  ).toMatchObject({ applied: true })
  const host = graph.getNodeById(toNodeId(HOST_ID)) as SubgraphNode
  expect(host).toBeInstanceOf(SubgraphNode)
  onTestFinished(disable)
  return { adapter, graph, subgraph: host.subgraph }
}

function liveNode(subgraph: LGraphType, id: number): LGraphNode {
  const node = subgraph.getNodeById(toNodeId(id))
  if (!node) throw new Error(`interior node ${id} is not on the canvas`)
  return node
}

const envelope = {
  actor: 'human:test:tab',
  base_version: 1,
  stamp: [1, 'human:test:tab'],
} satisfies Pick<Op, 'actor' | 'base_version' | 'stamp'>

function routedAdd(nodeId: number): Op {
  return {
    ...envelope,
    op_id: `op-add-${nodeId}`,
    op: 'add_node',
    path: [String(HOST_ID)],
    node_id: nodeId,
    class_type: 'interior-source',
    pos: [0, 0],
    node: {
      id: nodeId,
      type: 'interior-source',
      pos: [0, 0],
      inputs: [],
      outputs: [{ name: 'value', type: 'INT', links: [] }],
    },
  }
}

function routedConnect(
  linkId: number,
  fromNode: number,
  toSlot = 0,
  fromSlot = 0,
): Op {
  return {
    ...envelope,
    op_id: `op-connect-${linkId}`,
    op: 'connect',
    path: [String(HOST_ID)],
    link_id: linkId,
    from_node: fromNode,
    from_slot: fromSlot,
    to_node: SINK_ID,
    to_slot: toSlot,
    link_type: 'INT',
  }
}

function routedDelete(nodeId: number): Op {
  return {
    ...envelope,
    op_id: `op-delete-${nodeId}`,
    op: 'delete_node',
    path: [String(HOST_ID)],
    node_id: nodeId,
    removed_links: [],
  }
}

/** The live node feeding the sink's input, or null when nothing does. */
function sinkFeed(subgraph: LGraphType): string | null {
  const linkId = liveNode(subgraph, SINK_ID).inputs[0].link
  if (linkId == null) return null
  const link = subgraph.links.get(linkId)
  return link ? String(link.origin_id) : null
}

beforeEach(() => {
  LiteGraph.registerNodeType('interior-source', InteriorSource)
  LiteGraph.registerNodeType('interior-sink', InteriorSink)
})

describe('revertRejected on a refused routed interior add', () => {
  it('removes the interior node this tab added', () => {
    const { adapter, subgraph } = startFollower()
    const added = LiteGraph.createNode('interior-source')!
    added.id = toNodeId(ADDED_ID)
    subgraph.add(added)

    adapter.revertRejected('workflow', [routedAdd(ADDED_ID)])

    expect(subgraph.getNodeById(toNodeId(ADDED_ID))).toBeFalsy()
    expect(liveNode(subgraph, SOURCE_ID)).toBeTruthy()
  })

  it('removes an added node whose live id a remapped document node left free', () => {
    const { adapter, graph, subgraph } = startFollower({
      rootIdCollidesWithSource: true,
    })
    const remapped = subgraph.nodes.find(
      (node) =>
        node.type === 'interior-source' &&
        node.id !== toNodeId(OTHER_SOURCE_ID),
    )
    expect(
      remapped?.id,
      'the root node holding the source id remaps the interior source',
    ).not.toBe(toNodeId(SOURCE_ID))
    graph.remove(graph.getNodeById(toNodeId(SOURCE_ID))!)
    const added = LiteGraph.createNode('interior-source')!
    added.id = toNodeId(SOURCE_ID)
    subgraph.add(added)
    expect(added.id).toBe(toNodeId(SOURCE_ID))

    adapter.revertRejected('workflow', [routedAdd(SOURCE_ID)])

    expect(subgraph.getNodeById(toNodeId(SOURCE_ID))).toBeFalsy()
    expect(subgraph.getNodeById(remapped!.id)).toBe(remapped)
  })

  it('removes an added node marked as not removable', () => {
    const { adapter, subgraph } = startFollower()
    const added = LiteGraph.createNode('interior-source')!
    added.id = toNodeId(ADDED_ID)
    added.ignore_remove = true
    subgraph.add(added)

    adapter.revertRejected('workflow', [routedAdd(ADDED_ID)])

    expect(subgraph.getNodeById(toNodeId(ADDED_ID))).toBeFalsy()
  })

  it('keeps an interior node the document holds', () => {
    const { adapter, subgraph } = startFollower()
    const kept = liveNode(subgraph, SOURCE_ID)

    adapter.revertRejected('workflow', [routedAdd(SOURCE_ID)])

    expect(subgraph.getNodeById(toNodeId(SOURCE_ID))).toBe(kept)
  })
})

describe('revertRejected on a refused routed interior connect', () => {
  it('removes the interior link this tab drew', () => {
    const { adapter, subgraph } = startFollower()
    liveNode(subgraph, SOURCE_ID).connect(
      0,
      liveNode(subgraph, SINK_ID),
      0,
      undefined,
      { requestedId: toLinkId(ROUTED_LINK_ID) },
    )
    expect(sinkFeed(subgraph)).toBe(String(SOURCE_ID))

    adapter.revertRejected('workflow', [
      routedConnect(ROUTED_LINK_ID, SOURCE_ID),
    ])

    expect(sinkFeed(subgraph)).toBeNull()
    expect(subgraph.links.has(toLinkId(ROUTED_LINK_ID))).toBe(false)
  })

  it('removes the refused link when a document link with its id joins other nodes', () => {
    const { adapter, subgraph } = startFollower({ collidingDocLink: true })
    subgraph.removeLink(toLinkId(ROUTED_LINK_ID))
    liveNode(subgraph, OTHER_SOURCE_ID).connect(
      0,
      liveNode(subgraph, SINK_ID),
      0,
      undefined,
      { requestedId: toLinkId(ROUTED_LINK_ID) },
    )
    expect(sinkFeed(subgraph)).toBe(String(OTHER_SOURCE_ID))
    expect(liveNode(subgraph, SINK_ID).inputs[0].link).toBe(
      toLinkId(ROUTED_LINK_ID),
    )

    adapter.revertRejected('workflow', [
      routedConnect(ROUTED_LINK_ID, OTHER_SOURCE_ID),
    ])

    expect(sinkFeed(subgraph)).toBeNull()
  })

  it('removes the refused link on another input of the nodes a document link with its id joins', () => {
    const { adapter, subgraph } = startFollower({ sameNodesDocLink: true })
    subgraph.removeLink(toLinkId(ROUTED_LINK_ID))
    const sink = liveNode(subgraph, SINK_ID)
    liveNode(subgraph, SOURCE_ID).connect(0, sink, 1, undefined, {
      requestedId: toLinkId(ROUTED_LINK_ID),
    })
    expect(sink.inputs[1].link).toBe(toLinkId(ROUTED_LINK_ID))

    adapter.revertRejected('workflow', [
      routedConnect(ROUTED_LINK_ID, SOURCE_ID, 1),
    ])

    expect(sink.inputs[1].link).toBeNull()
  })

  it('removes the refused link from another output of the nodes a document link with its id joins', () => {
    const { adapter, subgraph } = startFollower({ sameNodesDocLink: true })
    subgraph.removeLink(toLinkId(ROUTED_LINK_ID))
    const sink = liveNode(subgraph, SINK_ID)
    liveNode(subgraph, SOURCE_ID).connect(1, sink, 0, undefined, {
      requestedId: toLinkId(ROUTED_LINK_ID),
    })
    expect(subgraph.links.get(toLinkId(ROUTED_LINK_ID))?.origin_slot).toBe(1)

    adapter.revertRejected('workflow', [
      routedConnect(ROUTED_LINK_ID, SOURCE_ID, 0, 1),
    ])

    const feed = subgraph.links.get(sink.inputs[0].link!)
    expect(feed?.origin_id).toBe(toNodeId(SOURCE_ID))
    expect(feed?.origin_slot).toBe(0)
  })

  it('does not replay a document link whose origin the same refused batch deleted', () => {
    const { adapter, subgraph } = startFollower({ docLink: true })
    subgraph.remove(liveNode(subgraph, SOURCE_ID))
    liveNode(subgraph, OTHER_SOURCE_ID).connect(
      0,
      liveNode(subgraph, SINK_ID),
      0,
      undefined,
      { requestedId: toLinkId(ROUTED_LINK_ID) },
    )

    const outcome = adapter.revertRejected('workflow', [
      routedDelete(SOURCE_ID),
      routedConnect(ROUTED_LINK_ID, OTHER_SOURCE_ID),
    ])

    expect(sinkFeed(subgraph)).toBeNull()
    expect(outcome).toMatchObject({ applied: true, failureCount: 0 })
    expect(adapter.hasPendingFailure('workflow')).toBe(false)
  })

  it('puts back the document link the refused connect replaced', () => {
    const { adapter, subgraph } = startFollower({ docLink: true })
    expect(sinkFeed(subgraph)).toBe(String(SOURCE_ID))
    liveNode(subgraph, OTHER_SOURCE_ID).connect(
      0,
      liveNode(subgraph, SINK_ID),
      0,
      undefined,
      { requestedId: toLinkId(ROUTED_LINK_ID) },
    )
    expect(sinkFeed(subgraph)).toBe(String(OTHER_SOURCE_ID))

    adapter.revertRejected('workflow', [
      routedConnect(ROUTED_LINK_ID, OTHER_SOURCE_ID),
    ])

    expect(sinkFeed(subgraph)).toBe(String(SOURCE_ID))
  })

  it('keeps a newer pending link into the same input', () => {
    const { adapter, subgraph } = startFollower({ docLink: true })
    const sink = liveNode(subgraph, SINK_ID)
    liveNode(subgraph, OTHER_SOURCE_ID).connect(0, sink, 0, undefined, {
      requestedId: toLinkId(ROUTED_LINK_ID),
    })
    const added = LiteGraph.createNode('interior-source')!
    added.id = toNodeId(ADDED_ID)
    subgraph.add(added)
    added.connect(0, sink, 0, undefined, {
      requestedId: toLinkId(ROUTED_LINK_ID + 1),
    })

    adapter.revertRejected(
      'workflow',
      [routedConnect(ROUTED_LINK_ID, OTHER_SOURCE_ID)],
      undefined,
      [routedConnect(ROUTED_LINK_ID + 1, ADDED_ID)],
    )

    expect(sinkFeed(subgraph)).toBe(String(ADDED_ID))
  })

  it('removes the links of a refused interior add with the node', () => {
    const { adapter, subgraph } = startFollower()
    const added = LiteGraph.createNode('interior-source')!
    added.id = toNodeId(ADDED_ID)
    subgraph.add(added)
    added.connect(0, liveNode(subgraph, SINK_ID), 0, undefined, {
      requestedId: toLinkId(ROUTED_LINK_ID),
    })

    adapter.revertRejected('workflow', [
      routedAdd(ADDED_ID),
      routedConnect(ROUTED_LINK_ID, ADDED_ID),
    ])

    expect(subgraph.getNodeById(toNodeId(ADDED_ID))).toBeFalsy()
    expect(sinkFeed(subgraph)).toBeNull()
  })

  it('puts back the subgraph input link a refused interior add displaced', () => {
    const { adapter, subgraph } = startFollower({ ioFeed: true })
    const sink = liveNode(subgraph, SINK_ID)
    expect(sink.inputs[0].link).not.toBeNull()
    const added = LiteGraph.createNode('interior-source')!
    added.id = toNodeId(ADDED_ID)
    subgraph.add(added)
    added.connect(0, sink, 0)
    expect(subgraph.links.get(sink.inputs[0].link!)?.origin_id).toBe(
      toNodeId(ADDED_ID),
    )

    adapter.revertRejected('workflow', [routedAdd(ADDED_ID)])

    expect(subgraph.getNodeById(toNodeId(ADDED_ID))).toBeFalsy()
    const restored = subgraph.links.get(sink.inputs[0].link!)
    expect(restored?.origin_id).toBe(SUBGRAPH_INPUT_ID)
    expect(restored?.origin_slot).toBe(0)
  })
})

describe('revertRejected restoring subgraph input links by declared identity', () => {
  function displaceFirstInput(subgraph: LGraphType) {
    const added = LiteGraph.createNode('interior-source')!
    added.id = toNodeId(ADDED_ID)
    subgraph.add(added)
    added.connect(0, liveNode(subgraph, SINK_ID), 0)
  }

  function boundaryFeed(subgraph: Subgraph, slot: number) {
    const linkId = liveNode(subgraph, SINK_ID).inputs[slot].link
    const link = linkId == null ? undefined : subgraph.links.get(linkId)
    return link?.origin_id === SUBGRAPH_INPUT_ID
      ? subgraph.inputs[link.origin_slot]?.id
      : null
  }

  function reported(errorType: string) {
    return vi
      .mocked(reportError)
      .mock.calls.filter(([, options]) => options.errorType === errorType)
  }

  it('does not let a renamed input capture the link of the declaration whose name it took', () => {
    const { adapter, subgraph } = startFollower({ ioFeeds: true })
    const [value, other] = subgraph.inputs
    subgraph.removeInput(other)
    value.name = 'other'
    displaceFirstInput(subgraph)

    adapter.revertRejected('workflow', [routedAdd(ADDED_ID)])

    expect(boundaryFeed(subgraph, 0)).toBe(value.id)
    expect(boundaryFeed(subgraph, 1)).toBeNull()
    expect(reported('agent_graph_link_unresolved')).toHaveLength(1)
  })

  it('settles a refusal whose displaced feed lost its input, so a later disconnect stays', () => {
    const { adapter, subgraph } = startFollower({ ioFeeds: true })
    const [value] = subgraph.inputs
    subgraph.removeInput(subgraph.inputs[1])
    displaceFirstInput(subgraph)

    adapter.revertRejected('workflow', [routedAdd(ADDED_ID)])

    expect(boundaryFeed(subgraph, 0)).toBe(value.id)
    expect(boundaryFeed(subgraph, 1)).toBeNull()
    expect(reported('agent_graph_link_unresolved')).toHaveLength(1)
    expect(adapter.hasPendingFailure('workflow')).toBe(false)

    liveNode(subgraph, SINK_ID).disconnectInput(0)
    adapter.retryFailed('workflow')

    expect(boundaryFeed(subgraph, 0)).toBeNull()
  })

  it('restores a feed from a definition whose inputs carry no IDs', () => {
    const { adapter, subgraph } = startFollower({
      ioFeed: true,
      inputsWithoutIds: true,
    })
    expect(subgraph.inputs.map((input) => input.id)).toEqual([undefined])
    displaceFirstInput(subgraph)

    adapter.revertRejected('workflow', [routedAdd(ADDED_ID)])

    const linkId = liveNode(subgraph, SINK_ID).inputs[0].link
    assert.exists(linkId)
    expect(subgraph.links.get(linkId)).toMatchObject({
      origin_id: SUBGRAPH_INPUT_ID,
      origin_slot: 0,
    })
    expect(adapter.hasPendingFailure('workflow')).toBe(false)
  })

  it('leaves a sink retyped against its feed empty without queueing a retry', () => {
    const { adapter, subgraph } = startFollower({ ioFeed: true })
    displaceFirstInput(subgraph)
    liveNode(subgraph, SINK_ID).inputs[0].type = 'STRING'

    adapter.revertRejected('workflow', [routedAdd(ADDED_ID)])

    expect(boundaryFeed(subgraph, 0)).toBeNull()
    expect(reported('agent_graph_link_unresolved')).toHaveLength(1)
    expect(adapter.hasPendingFailure('workflow')).toBe(false)
  })

  it.for([
    { label: 'alone', refused: [routedAdd(ADDED_ID)] },
    {
      label: 'with the delete',
      refused: [routedAdd(ADDED_ID), routedDelete(OTHER_SINK_ID)],
    },
  ])(
    'settles a refused add $label when another destination was deleted, so later edits stay',
    ({ refused }) => {
      const { adapter, subgraph } = startFollower({
        ioFeeds: true,
        secondDestination: true,
      })
      displaceFirstInput(subgraph)
      subgraph.remove(liveNode(subgraph, OTHER_SINK_ID))

      adapter.revertRejected('workflow', refused)

      expect(boundaryFeed(subgraph, 0)).toBe(subgraph.inputs[0].id)
      expect(subgraph.getNodeById(toNodeId(OTHER_SINK_ID))).toBeFalsy()
      expect(adapter.hasPendingFailure('workflow')).toBe(false)

      const sink = liveNode(subgraph, SINK_ID)
      sink.disconnectInput(0)
      liveNode(subgraph, OTHER_SOURCE_ID).connect(0, sink, 1)
      adapter.retryFailed('workflow')

      expect(boundaryFeed(subgraph, 0)).toBeNull()
      expect(sink.getInputLink(1)?.origin_id).toBe(toNodeId(OTHER_SOURCE_ID))
    },
  )

  it('still restores a recreated namesake that no declaration owns', () => {
    const { adapter, subgraph } = startFollower({ ioFeeds: true })
    subgraph.removeInput(subgraph.inputs[1])
    const recreated = subgraph.addInput('other', 'INT')
    displaceFirstInput(subgraph)

    adapter.revertRejected('workflow', [routedAdd(ADDED_ID)])

    expect(boundaryFeed(subgraph, 1)).toBe(recreated.id)
  })

  it('reports a restored subgraph input link the live sink vetoes', () => {
    const { adapter, subgraph } = startFollower({ ioFeed: true })
    displaceFirstInput(subgraph)
    const veto = vi.fn(() => false)
    liveNode(subgraph, SINK_ID).onConnectInput = veto

    adapter.revertRejected('workflow', [routedAdd(ADDED_ID)])
    adapter.retryFailed('workflow')

    expect(boundaryFeed(subgraph, 0)).toBeNull()
    expect(reported('agent_graph_link_refused')).toHaveLength(1)
    expect(adapter.hasPendingFailure('workflow')).toBe(false)
    expect(veto).toHaveBeenCalledOnce()
  })

  it('reports a later veto of a link that was first unresolved', () => {
    const { adapter, subgraph } = startFollower({ ioFeed: true })
    displaceFirstInput(subgraph)
    const [input] = subgraph.inputs
    const { type } = input
    input.type = 'STRING'

    adapter.revertRejected('workflow', [routedAdd(ADDED_ID)])
    expect(reported('agent_graph_link_unresolved')).toHaveLength(1)

    input.type = type
    liveNode(subgraph, SINK_ID).onConnectInput = () => false
    adapter.revertRejected('workflow', [routedAdd(ADDED_ID)])

    expect(boundaryFeed(subgraph, 0)).toBeNull()
    expect(reported('agent_graph_link_refused')).toHaveLength(1)
  })

  it('does not report an unresolved declaration whose live input is already fed', () => {
    const { adapter, subgraph } = startFollower({ ioFeeds: true })
    subgraph.removeInput(subgraph.inputs[1])
    liveNode(subgraph, OTHER_SOURCE_ID).connect(
      0,
      liveNode(subgraph, SINK_ID),
      1,
    )
    displaceFirstInput(subgraph)

    adapter.revertRejected('workflow', [routedAdd(ADDED_ID)])

    expect(boundaryFeed(subgraph, 0)).toBe(subgraph.inputs[0].id)
    expect(reported('agent_graph_link_unresolved')).toHaveLength(0)
    expect(liveNode(subgraph, SINK_ID).getInputLink(1)?.origin_id).toBe(
      toNodeId(OTHER_SOURCE_ID),
    )
  })
})
