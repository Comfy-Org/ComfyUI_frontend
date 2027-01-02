import {
  SCHEMA_VERSION,
  applyOps,
  linksMap,
  mint,
  nodesMap,
} from '@comfyorg/comfy-multi-player'
import type { Op, WidgetCatalog } from '@comfyorg/comfy-multi-player'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ISerializedGraph } from '@comfyorg/graph-model/serialisation'
import type { Rect } from '@comfyorg/shared-frontend-utils/geometry'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as Y from 'yjs'

import { assert } from '@/base/assert'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

import { toWorkflowJson } from './__fixtures__/workflowJson'
import { AgentCrdtProjection } from './agentCrdtProjection'
import { FollowerDoc } from './followerDoc'
import type { ClassifiedDocUpdate } from './layoutFollowerBridge'
import { LiveGraphApplier } from './liveGraphApplier'

class TestSource extends LGraphNode {
  static override title = 'Test Source'
  constructor() {
    super('Test Source')
    this.addWidget('number', 'steps', 20, () => {}, { min: 1, max: 100 })
    this.addWidget('number', 'seed', 7, () => {}, { min: 0 })
    this.addOutput('image', 'IMAGE')
    this.serialize_widgets = true
  }
}

/** Another class with TestNote's input: a reused id must not take its link. */
class TestReader extends LGraphNode {
  static override title = 'Test Reader'
  constructor() {
    super('Test Reader')
    this.addInput('image', 'IMAGE')
  }
}

/** Another class with TestSource's output: a reused id must not feed its link. */
class TestEmitter extends LGraphNode {
  static override title = 'Test Emitter'
  constructor() {
    super('Test Emitter')
    this.addOutput('image', 'IMAGE')
  }
}

class TestNote extends LGraphNode {
  static override title = 'Note'
  constructor() {
    super('Note')
    this.addInput('image', 'IMAGE')
    this.addWidget('markdown', 'text', '', () => {}, { multiline: true })
    this.serialize_widgets = true
  }
}

function widgetsOf(node: LGraphNode) {
  assert(node.widgets, 'test node registers widgets', { title: node.title })
  return node.widgets
}

const WORKFLOW_ID = 'wf-a'
const CATALOG: WidgetCatalog = {
  types: { TestSource: { widget_order: ['steps', 'seed'] } },
}

const HOST_OP: Pick<Op, 'actor' | 'base_version' | 'stamp'> = {
  actor: 'agent:test:turn-1',
  base_version: 1,
  stamp: [1, 'agent:test:turn-1'],
}

function applyHostOp(host: Y.Doc, op: Op) {
  expect(applyOps(host, [op], CATALOG).outcomes).toEqual([
    { op_id: op.op_id, outcome: 'applied' },
  ])
}

type FrameClassification = Pick<ClassifiedDocUpdate, 'actor'> &
  Partial<Pick<ClassifiedDocUpdate, 'catchUp' | 'beforeSubscribeAck' | 'opIds'>>

function createRegisteredNode<T extends LGraphNode>(
  type: string,
  NodeClass: new () => T,
): T {
  const node = LiteGraph.createNode(type)
  if (!(node instanceof NodeClass)) throw new Error(`${type} not registered`)
  return node
}

/** The live graph a user built and saved before the agent ever bound to it. */
function buildLiveGraph() {
  const graph = new LGraph()
  const source = createRegisteredNode('TestSource', TestSource)
  const note = createRegisteredNode('TestNote', TestNote)
  graph.add(source)
  graph.add(note)
  source.pos = [10, 20]
  note.pos = [400, 20]
  note.title = 'Release notes'
  widgetsOf(source)[0].value = 21
  widgetsOf(note)[0].value = '# Draft'
  source.connect(0, note, 0)
  return { graph, source, note }
}

function renderedBox(node: LGraphNode): Rect {
  const out: Rect = [0, 0, 0, 0]
  node.measure(out)
  return out
}

function renderedBoxesOverlap(a: LGraphNode, b: LGraphNode): boolean {
  const [ax, ay, aw, ah] = renderedBox(a)
  const [bx, by, bw, bh] = renderedBox(b)
  return ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah
}

/** A canvas context whose text measures {@link width} px wide. */
function measuringContext(width: number) {
  return fromPartial<CanvasRenderingContext2D>({
    font: '',
    measureText: () => fromPartial<TextMetrics>({ width }),
  })
}

function snapshot(graph: LGraph) {
  const scope = graphScopeOf(graph)
  const widgetStore = useWidgetValueStore()
  return {
    live: graph._nodes.map((node) => ({
      id: node.id,
      type: node.type,
      title: node.title,
      widgets: node.widgets?.map(({ name, type, value }) => [
        name,
        type,
        value,
      ]),
    })),
    records: useNodeDataStore()
      .getGraphNodesFor(scope.rootGraphId, scope.owningGraphId)
      .map(({ id, type, title }) => ({ id, type, title })),
    storeWidgets: graph._nodes.map((node) =>
      widgetStore
        .getNodeWidgets(scope.rootGraphId, node.id)
        .map(({ name, type, options, value }) => [name, type, options, value]),
    ),
    links: [...graph.links.values()].map((link) => [
      link.id,
      link.origin_id,
      link.origin_slot,
      link.target_id,
      link.target_slot,
    ]),
    serialized: graph
      .serialize()
      .nodes.map(({ id, title, widgets_values }) => ({
        id,
        title,
        widgets_values,
      })),
  }
}

function bindAndCatchUp(
  graph: LGraph,
  saved: ISerializedGraph,
  deps: ConstructorParameters<typeof AgentCrdtProjection>[1] = {},
  getGraph: () => LGraph = () => graph,
) {
  const host = mint(toWorkflowJson(saved), CATALOG)
  const follower = new FollowerDoc()
  const projection = new AgentCrdtProjection(getGraph, deps)
  projection.bind(WORKFLOW_ID, follower)
  let seq = 0
  const deliver = (update: Uint8Array, classification: FrameClassification) => {
    follower.applyRemoteUpdate(update)
    expect(
      projection.applyFrame({
        workflowId: WORKFLOW_ID,
        seq: ++seq,
        update,
        opIds: [],
        ...classification,
      }),
    ).toMatchObject({ applied: true })
  }
  deliver(Y.encodeStateAsUpdate(host), {
    actor: 'agent:comfy:host',
    catchUp: true,
  })
  const hostEdit = (
    edit: () => void,
    classification: FrameClassification = {
      actor: 'agent:comfy:host',
      catchUp: false,
    },
  ) => {
    const before = Y.encodeStateVector(host)
    host.transact(edit)
    deliver(Y.encodeStateAsUpdate(host, before), classification)
  }
  const destroy = () => {
    projection.destroy()
    follower.destroy()
    host.destroy()
  }
  return { host, hostEdit, projection, destroy }
}

describe('AgentCrdtProjection graph reconfiguration', () => {
  it('reapplies a retained document link after the live graph drops it', () => {
    const { graph, note } = buildLiveGraph()
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const linkId = note.getInputLink(0)?.id

    note.disconnectInput(0)
    expect(note.getInputLink(0)).toBeNull()

    projection.reconcileLinks(WORKFLOW_ID)

    expect(note.getInputLink(0)?.id).toBe(linkId)
  })

  it('does not replay a retained link into an input owned by a pending local edit', () => {
    const { graph, note } = buildLiveGraph()
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    note.disconnectInput(0)
    expect(note.getInputLink(0)).toBeNull()

    projection.reconcileLinks(WORKFLOW_ID, (_nodeId, slot) => slot === 0)

    expect(note.getInputLink(0)).toBeNull()
  })

  it('leaves a live-only workflow link alone during retained-link repair', () => {
    const { graph, note } = buildLiveGraph()
    const saved = structuredClone(graph.serialize())
    saved.links = []
    const { projection, destroy } = bindAndCatchUp(graph, saved)
    onTestFinished(destroy)

    expect(note.getInputLink(0)).not.toBeNull()

    expect(projection.reconcileLinks(WORKFLOW_ID)).toMatchObject({
      applied: false,
    })

    expect(note.getInputLink(0)).not.toBeNull()
  })

  it('does not retain a failed configure repair for a later graph', () => {
    const { graph, source, note } = buildLiveGraph()
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    note.disconnectInput(0)
    vi.spyOn(source, 'connect').mockImplementationOnce(() => {
      throw new Error('configure repair failed')
    })

    expect(projection.reconcileLinks(WORKFLOW_ID)).toMatchObject({
      applied: true,
      failureCount: 1,
    })
    expect(projection.hasPendingFailure(WORKFLOW_ID)).toBe(false)
  })

  it('keeps a failed configure repair as evidence until a later repair reconnects the link', () => {
    const { graph, source, note } = buildLiveGraph()
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const linkId = note.getInputLink(0)?.id

    note.disconnectInput(0)
    vi.spyOn(source, 'connect').mockImplementationOnce(() => {
      throw new Error('configure repair failed')
    })
    projection.reconcileLinks(WORKFLOW_ID)

    expect(note.getInputLink(0)).toBeNull()
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)
    expect(projection.retryFailed(WORKFLOW_ID)).toBeNull()
    expect(note.getInputLink(0)).toBeNull()
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)
    graph.remove(source)
    projection.reconcileLinks(WORKFLOW_ID)
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)
    graph.add(source)

    expect(projection.reconcileLinks(WORKFLOW_ID)).toMatchObject({
      applied: true,
      failureCount: 0,
    })
    expect(note.getInputLink(0)?.id).toBe(linkId)
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(false)
  })

  it('ends failed configure repair evidence once the document drops the link or the graph is replaced', () => {
    const { graph, source, note } = buildLiveGraph()
    let liveGraph: LGraph = graph
    const { host, hostEdit, projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
      {},
      () => liveGraph,
    )
    onTestFinished(destroy)
    const failRepair = () => {
      note.disconnectInput(0)
      vi.spyOn(source, 'connect').mockImplementationOnce(() => {
        throw new Error('configure repair failed')
      })
      projection.reconcileLinks(WORKFLOW_ID)
    }

    failRepair()
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)
    liveGraph = buildLiveGraph().graph
    expect(projection.hasRecordedRepair(WORKFLOW_ID)).toBe(true)
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(false)

    liveGraph = graph
    failRepair()
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)
    hostEdit(() => linksMap(host).clear())
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(false)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931#discussion_r5057734920
  it('keeps a live-only connection that occupies a retained link input', () => {
    const { graph, note } = buildLiveGraph()
    const other = createRegisteredNode('TestSource', TestSource)
    graph.add(other)
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    const liveOnly = other.connect(0, note, 0)
    expect(note.getInputLink(0)?.id).toBe(liveOnly?.id)

    expect(projection.reconcileLinks(WORKFLOW_ID)).toMatchObject({
      applied: false,
    })
    expect(note.getInputLink(0)?.origin_id).toBe(other.id)
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(false)
  })

  // Guard from the deleted-link inverse on #25935: an occupant the document
  // already deleted predates the document and must not survive repair.
  it('replaces an occupant the document deleted with the retained link', () => {
    const { graph, source, note } = buildLiveGraph()
    const other = createRegisteredNode('TestSource', TestSource)
    graph.add(other)
    const stale = note.getInputLink(0)!
    const saved = structuredClone(graph.serialize())
    const { host, hostEdit, projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(saved),
    )
    onTestFinished(destroy)
    const replacementId = 900
    hostEdit(() => {
      applyHostOp(host, {
        ...HOST_OP,
        op_id: 'd15c'.padEnd(32, '0'),
        stamp: [2, HOST_OP.actor],
        op: 'disconnect',
        link_id: stale.id,
        to_node: note.id,
        to_slot: 0,
      })
      applyHostOp(host, {
        ...HOST_OP,
        op_id: 'c0nn'.padEnd(32, '0'),
        stamp: [3, HOST_OP.actor],
        op: 'connect',
        link_id: replacementId,
        from_node: other.id,
        from_slot: 0,
        to_node: note.id,
        to_slot: 0,
        link_type: 'IMAGE',
      })
    })
    expect(note.getInputLink(0)?.origin_id).toBe(other.id)

    graph.configure(saved)
    const reopened = graph.getNodeById(note.id)!
    expect(reopened.getInputLink(0)?.origin_id).toBe(source.id)

    projection.reconcileLinks(WORKFLOW_ID)
    expect(reopened.getInputLink(0)?.origin_id).toBe(other.id)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931#discussion_r5057734926
  it('keeps failed repair evidence for a link a later repair skips as locally owned', () => {
    const { graph, source, note } = buildLiveGraph()
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    note.disconnectInput(0)
    vi.spyOn(source, 'connect').mockImplementationOnce(() => {
      throw new Error('configure repair failed')
    })
    projection.reconcileLinks(WORKFLOW_ID)
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)

    projection.reconcileLinks(WORKFLOW_ID, (_nodeId, slot) => slot === 0)

    expect(note.getInputLink(0)).toBeNull()
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)
  })

  it('keeps failed repair evidence for a skipped link while another link repairs', () => {
    const { graph, source, note } = buildLiveGraph()
    const second = createRegisteredNode('TestNote', TestNote)
    graph.add(second)
    source.connect(0, second, 0)
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    note.disconnectInput(0)
    second.disconnectInput(0)
    vi.spyOn(source, 'connect').mockImplementation(() => {
      throw new Error('configure repair failed')
    })
    projection.reconcileLinks(WORKFLOW_ID)
    vi.mocked(source.connect).mockRestore()
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)

    projection.reconcileLinks(
      WORKFLOW_ID,
      (nodeId) => nodeId === String(note.id),
    )

    expect(second.getInputLink(0)?.origin_id).toBe(source.id)
    expect(note.getInputLink(0)).toBeNull()
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)
  })

  // A document link names nodes by id and type. When the live id is reused by
  // another class, the live node is not the one the link names, in either
  // direction: the repair must not wire it, and the canvas stays out of sync.
  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931
  function reuseId<T extends LGraphNode>(
    graph: LGraph,
    replaced: LGraphNode,
    type: string,
    NodeClass: new () => T,
  ): T {
    const reused = createRegisteredNode(type, NodeClass)
    graph.remove(replaced)
    reused.id = replaced.id
    graph.add(reused)
    expect(graph.getNodeById(replaced.id)).toBe(reused)
    return reused
  }

  it('does not replay a retained link into a reused target id of another type', () => {
    const { graph, note } = buildLiveGraph()
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const reader = reuseId(graph, note, 'TestReader', TestReader)

    expect(projection.reconcileLinks(WORKFLOW_ID)).toMatchObject({
      applied: false,
    })

    expect(graph.links.size).toBe(0)
    expect(reader.getInputLink(0)).toBeNull()
    expect(projection.hasRecordedRepair(WORKFLOW_ID)).toBe(true)
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)
  })

  it('does not replay a retained link from a reused origin id of another type', () => {
    const { graph, source, note } = buildLiveGraph()
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const emitter = reuseId(graph, source, 'TestEmitter', TestEmitter)

    expect(projection.reconcileLinks(WORKFLOW_ID)).toMatchObject({
      applied: false,
    })

    expect(graph.links.size).toBe(0)
    expect(note.getInputLink(0)).toBeNull()
    expect(emitter.outputs[0].links ?? []).toEqual([])
    expect(projection.hasRecordedRepair(WORKFLOW_ID)).toBe(true)
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)
  })

  it('still replays a retained link into a same-type node that reuses the id', () => {
    const { graph, source, note } = buildLiveGraph()
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const linkId = note.getInputLink(0)?.id
    const reopened = reuseId(graph, note, 'TestNote', TestNote)

    expect(projection.reconcileLinks(WORKFLOW_ID)).toMatchObject({
      applied: true,
      failureCount: 0,
    })
    expect(reopened.getInputLink(0)).toMatchObject({
      id: linkId,
      origin_id: source.id,
    })
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(false)
  })

  function graphWithReusedLinkId(previouslyConnected: boolean) {
    const { graph, source, note } = buildLiveGraph()
    const other = createRegisteredNode('TestNote', TestNote)
    graph.add(other)
    if (previouslyConnected) source.connect(0, other, 0)
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const id = note.getInputLink(0)!.id
    note.disconnectInput(0)
    if (previouslyConnected) other.disconnectInput(0)
    expect(
      source.connect(0, other, 0, undefined, { requestedId: id })?.id,
    ).toBe(id)

    return { projection, other, note, id }
  }

  it.for([false, true])(
    'preserves a reused link id on another input (previously connected: %s)',
    (previouslyConnected) => {
      const { projection, other, note, id } =
        graphWithReusedLinkId(previouslyConnected)
      projection.reconcileLinks(WORKFLOW_ID)

      expect(other.getInputLink(0)?.id).toBe(id)
      expect(note.getInputLink(0)).toBeNull()
    },
  )

  it('records a type mismatch on a prewired replacement with a renamed input', () => {
    const { graph, source, note } = buildLiveGraph()
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const id = note.getInputLink(0)!.id
    const reader = reuseId(graph, note, 'TestReader', TestReader)
    reader.inputs[0].name = 'renamed'
    expect(
      source.connect(0, reader, 0, undefined, { requestedId: id })?.id,
    ).toBe(id)

    projection.reconcileLinks(WORKFLOW_ID)

    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)
    expect(reader.getInputLink(0)?.id).toBe(id)
  })

  it('keeps a failed repair when a wired replacement has a different type', () => {
    const { graph, source, note } = buildLiveGraph()
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const id = note.getInputLink(0)!.id
    const reader = reuseId(graph, note, 'TestReader', TestReader)
    projection.reconcileLinks(WORKFLOW_ID)
    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)
    expect(
      source.connect(0, reader, 0, undefined, { requestedId: id })?.id,
    ).toBe(id)

    projection.reconcileLinks(WORKFLOW_ID)

    expect(projection.hasFailedRepair(WORKFLOW_ID)).toBe(true)
    expect(reader.getInputLink(0)?.id).toBe(id)
  })

  // Same class, same input, but the live input holds a different connection
  // under the document link's id. That connection is live-only: the repair
  // must not replace it with the document's link.
  it('does not replay a retained link over a live link that reuses its id from another origin', () => {
    const { graph, source, note } = buildLiveGraph()
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const linkId = note.getInputLink(0)!.id
    const other = createRegisteredNode('TestSource', TestSource)
    graph.add(other)
    graph.removeLink(linkId)
    expect(
      other.connect(0, note, 0, undefined, { requestedId: linkId })?.id,
    ).toBe(linkId)

    projection.reconcileLinks(WORKFLOW_ID)

    expect(note.getInputLink(0)).toMatchObject({
      id: linkId,
      origin_id: other.id,
    })
    expect(source.outputs[0].links ?? []).toEqual([])
    expect(graph.links.size).toBe(1)
  })

  // Same origin node, but another output feeds the input under the document
  // link's id: still a different connection, so the repair keeps it too.
  it('does not replay a retained link over a live link that reuses its id from another output', () => {
    const { graph, source, note } = buildLiveGraph()
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const linkId = note.getInputLink(0)!.id
    source.addOutput('preview', 'IMAGE')
    graph.removeLink(linkId)
    expect(
      source.connect(1, note, 0, undefined, { requestedId: linkId })?.id,
    ).toBe(linkId)

    projection.reconcileLinks(WORKFLOW_ID)

    expect(note.getInputLink(0)).toMatchObject({
      id: linkId,
      origin_id: source.id,
      origin_slot: 1,
    })
    expect(source.outputs[0].links ?? []).toEqual([])
    expect(graph.links.size).toBe(1)
  })

  it('does not reapply matching links or an unreadable document', () => {
    const { graph, note } = buildLiveGraph()
    const { host, hostEdit, projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    expect(projection.reconcileLinks(WORKFLOW_ID)).toMatchObject({
      applied: false,
    })

    hostEdit(() =>
      host.getMap('meta').set('schema_version', SCHEMA_VERSION + 1),
    )
    note.disconnectInput(0)

    expect(projection.reconcileLinks(WORKFLOW_ID)).toMatchObject({
      applied: false,
    })
    expect(note.getInputLink(0)).toBeNull()
  })
})

beforeEach(() => {
  LiteGraph.registerNodeType('TestSource', TestSource)
  LiteGraph.registerNodeType('TestNote', TestNote)
  LiteGraph.registerNodeType('TestReader', TestReader)
  LiteGraph.registerNodeType('TestEmitter', TestEmitter)
})

describe('AgentCrdtProjection catch-up deferred until the graph loads', () => {
  function convertedGraphAwaitingCatchUp(
    initial: FrameClassification = {
      actor: 'agent:comfy:host',
      catchUp: true,
    },
  ) {
    const graph = new LGraph()
    const subgraph = createTestSubgraph({ rootGraph: graph, inputs: [] })
    graph.subgraphs.set(subgraph.id, subgraph)
    const interior = createRegisteredNode('TestSource', TestSource)
    interior.id = toNodeId(1)
    subgraph.add(interior)
    graph.add(createTestSubgraphNode(subgraph, { id: 501 }))
    const host = mint(
      {
        nodes: [
          {
            id: 1,
            type: 'TestSource',
            pos: [0, 0],
            size: [210, 100],
            flags: {},
            order: 0,
            mode: 0,
            outputs: [{ name: 'image', type: 'IMAGE', links: [] }],
            properties: {},
            widgets_values: [20, 7],
          },
        ],
        links: [],
      },
      CATALOG,
    )
    const follower = new FollowerDoc()
    let loaded: LGraph | null = null
    const projection = new AgentCrdtProjection(() => loaded)
    projection.bind(WORKFLOW_ID, follower)
    onTestFinished(() => {
      projection.destroy()
      follower.destroy()
    })
    let seq = 0
    const deliver = (
      update: Uint8Array,
      classification: FrameClassification,
    ) => {
      follower.applyRemoteUpdate(update)
      expect(
        projection.applyFrame({
          workflowId: WORKFLOW_ID,
          seq: ++seq,
          update,
          opIds: [],
          ...classification,
        }),
      ).toMatchObject({ applied: false })
    }
    deliver(Y.encodeStateAsUpdate(host), initial)
    const rootTypes = () => graph._nodes.map((node) => node.type)
    return {
      graph,
      host,
      deliver,
      rootTypes,
      load: () => {
        loaded = graph
        return projection.applyCollected(WORKFLOW_ID)
      },
    }
  }

  it('keeps a converted node in its subgraph when only the catch-up was held', () => {
    const { load, rootTypes } = convertedGraphAwaitingCatchUp()

    expect(load()).toMatchObject({ applied: true, failureCount: 0 })

    expect(rootTypes()).not.toContain('TestSource')
  })

  it.for([
    { beforeSubscribeAck: true, actor: undefined, added: false },
    { beforeSubscribeAck: false, actor: undefined, added: true },
    { beforeSubscribeAck: true, actor: 'agent-remote', added: true },
  ])(
    'projects a deferred frame with beforeSubscribeAck=$beforeSubscribeAck and actor=$actor',
    ({ beforeSubscribeAck, actor, added }) => {
      const { load, rootTypes } = convertedGraphAwaitingCatchUp({
        beforeSubscribeAck,
        actor,
        catchUp: false,
      })
      expect(load()).toMatchObject({
        applied: true,
        failureCount: added ? 1 : 0,
      })
      expect(rootTypes().includes('TestSource')).toBe(added)
    },
  )

  it('adds the node when a live frame was held after the catch-up', () => {
    const { host, deliver, load, rootTypes } = convertedGraphAwaitingCatchUp()
    const before = Y.encodeStateVector(host)
    host.getMap('meta').set('touched', true)
    deliver(Y.encodeStateAsUpdate(host, before), {
      actor: 'agent:test:turn-1',
      catchUp: false,
    })

    load()

    expect(rootTypes()).toContain('TestSource')
  })
})

describe('AgentCrdtProjection catch-up over a live graph', () => {
  it.for([
    {
      name: 'live agent frame',
      actor: 'agent:test:turn-1',
      catchUp: false,
      expected: [20, 230],
    },
    {
      name: 'agent catch-up frame',
      actor: 'agent:test:turn-1',
      catchUp: true,
      expected: [20, 30],
    },
    {
      name: 'live human frame',
      actor: 'human:test:tab-1',
      catchUp: false,
      expected: [20, 30],
    },
    {
      name: 'unclassified agent frame',
      actor: 'agent:test:turn-1',
      catchUp: undefined,
      expected: [20, 30],
    },
  ])(
    'classifies an overlapping insertion from a $name',
    ({ actor, catchUp, expected }) => {
      const { graph, source, note } = buildLiveGraph()
      source.setSize([200, 100])
      note.setSize([200, 100])
      const { host, hostEdit, destroy } = bindAndCatchUp(
        graph,
        structuredClone(graph.serialize()),
      )
      onTestFinished(destroy)
      const inserted = {
        ...structuredClone(note.serialize()),
        id: 3,
        pos: [20, 30] as [number, number],
        title: 'Inserted note',
      }

      hostEdit(
        () => {
          nodesMap(host).set('3', new Y.Map<unknown>(Object.entries(inserted)))
        },
        { actor, catchUp },
      )

      expect([...(graph.getNodeById(toNodeId(3))?.pos ?? [])]).toEqual(expected)
    },
  )

  it('leaves a saved workflow displayed as saved after the catch-up frame re-reconciles it', () => {
    const { graph, source, note } = buildLiveGraph()
    const saved = structuredClone(graph.serialize())

    const { destroy } = bindAndCatchUp(graph, saved)

    expect(graph.getNodeById(toNodeId(1))).toBe(source)
    expect(graph.getNodeById(toNodeId(2))).toBe(note)
    expect(snapshot(graph)).toEqual({
      live: [
        {
          id: toNodeId(1),
          type: 'TestSource',
          title: 'Test Source',
          widgets: [
            ['steps', 'number', 21],
            ['seed', 'number', 7],
          ],
        },
        {
          id: toNodeId(2),
          type: 'TestNote',
          title: 'Release notes',
          widgets: [['text', 'markdown', '# Draft']],
        },
      ],
      records: [
        { id: toNodeId(1), type: 'TestSource', title: 'Test Source' },
        { id: toNodeId(2), type: 'TestNote', title: 'Release notes' },
      ],
      storeWidgets: [
        [
          ['steps', 'number', { min: 1, max: 100 }, 21],
          ['seed', 'number', { min: 0 }, 7],
        ],
        [['text', 'markdown', { multiline: true }, '# Draft']],
      ],
      links: [[1, toNodeId(1), 0, toNodeId(2), 0]],
      serialized: [
        { id: 1, title: undefined, widgets_values: [21, 7] },
        { id: 2, title: 'Release notes', widgets_values: ['# Draft'] },
      ],
    })
    destroy()
  })

  it('keeps an omitted positional sibling through a partial widget update and a save/reload', () => {
    const { graph, source } = buildLiveGraph()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )

    hostEdit(() => {
      const node = nodesMap(host).get('1')
      if (!(node instanceof Y.Map)) throw new Error('node 1 is not in the doc')
      node.set('widgets', new Y.Map([['steps', 30]]))
    })

    expect(widgetsOf(source).map(({ value }) => value)).toEqual([30, 7])
    const saved = structuredClone(graph.serialize())
    expect(saved.nodes[0].widgets_values).toEqual([30, 7])

    graph.configure(saved)
    expect(
      graph.getNodeById(toNodeId(1))?.widgets?.map((w) => w.value),
    ).toEqual([30, 7])
    destroy()
  })

  it('keeps a local node whose add has not reached the doc through a later incremental frame', () => {
    const { graph } = buildLiveGraph()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const local = createRegisteredNode('TestSource', TestSource)
    graph.add(local)

    hostEdit(() => {
      const source = nodesMap(host).get('1')
      if (!(source instanceof Y.Map))
        throw new Error('node 1 is not in the doc')
      source.set('title', 'Remote title')
    })

    expect(graph.getNodeById(local.id)).toBe(local)
    expect(
      useNodeDataStore()
        .getGraphNodesFor(
          graphScopeOf(graph).rootGraphId,
          graphScopeOf(graph).owningGraphId,
        )
        .map(({ id }) => String(id)),
    ).toContain(String(local.id))
    expect(graph.serialize().nodes.map(({ id }) => String(id))).toContain(
      local.id,
    )
  })

  it('replaces the graph with the new lineage only when its first frame arrives after a reset', () => {
    const { graph, source, note } = buildLiveGraph()
    const { projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const local = createRegisteredNode('TestSource', TestSource)
    graph.add(local)

    projection.replaceOnNextFrame(WORKFLOW_ID)

    expect(graph._nodes).toEqual([source, note, local])

    const replacement = new FollowerDoc()
    const lineage = mint(
      toWorkflowJson({
        ...structuredClone(graph.serialize()),
        nodes: [{ ...structuredClone(source.serialize()), title: 'Reminted' }],
        links: [],
      }),
      CATALOG,
    )
    onTestFinished(() => {
      replacement.destroy()
      lineage.destroy()
    })
    projection.bind(WORKFLOW_ID, replacement)
    const update = Y.encodeStateAsUpdate(lineage)
    replacement.applyRemoteUpdate(update)

    expect(
      projection.applyFrame({
        workflowId: WORKFLOW_ID,
        seq: 1,
        update,
        actor: 'agent:comfy:host',
        opIds: [],
      }),
    ).toEqual({
      applied: true,
      hadChanges: true,
      nodes: { added: ['1'], removed: [] },
      createdNodeIds: [],
      failureCount: 0,
      failureKinds: {},
    })
    expect(graph._nodes).toEqual([source])
    expect(source.title).toBe('Reminted')
    expect(graph.links.size).toBe(0)
  })

  it('removes the groups a host clear drops and keeps a group the document never held', () => {
    const { graph } = buildLiveGraph()
    const prompt = new LiteGraph.LGraphGroup('Prompt group')
    const output = new LiteGraph.LGraphGroup('Output group')
    graph.add(prompt)
    graph.add(output)
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const drawnAfterMint = new LiteGraph.LGraphGroup('Drawn after mint')
    graph.add(drawnAfterMint)

    hostEdit(() =>
      applyHostOp(host, {
        ...HOST_OP,
        op_id: 'c1ea'.padEnd(32, '0'),
        op: 'clear',
        removed_nodes: [1, 2],
      }),
    )

    expect(graph._nodes).toEqual([])
    expect(graph.groups).toEqual([drawnAfterMint])
  })

  it('keeps only the groups the document holds again when retrying', () => {
    const { graph } = buildLiveGraph()
    const restored = new LiteGraph.LGraphGroup('Prompt group')
    const dropped = new LiteGraph.LGraphGroup('Output group')
    graph.add(restored)
    graph.add(dropped)
    const { host, hostEdit, projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const mintedGroups = host.getMap('meta').get('groups')
    assert(Array.isArray(mintedGroups), 'mint wrote meta.groups')
    const [restoredGroup] = mintedGroups

    function fail(): never {
      throw new Error('remove failed')
    }
    vi.spyOn(graph, 'remove')
      .mockImplementationOnce(fail)
      .mockImplementationOnce(fail)
    hostEdit(() => host.getMap('meta').set('groups', []))
    expect(projection.hasPendingFailure(WORKFLOW_ID)).toBe(true)
    expect(graph.groups).toEqual([restored, dropped])

    hostEdit(() => host.getMap('meta').set('groups', [restoredGroup]))
    expect(projection.retryFailed(WORKFLOW_ID)).toMatchObject({
      failureCount: 0,
    })
    expect(graph.groups).toEqual([restored])
    expect(projection.hasPendingFailure(WORKFLOW_ID)).toBe(false)
  })

  it('retries later failed frames past one that keeps failing', () => {
    const { graph, source, note } = buildLiveGraph()
    const { host, hostEdit, projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const remove = graph.remove.bind(graph)
    let noteFailures = 1
    vi.spyOn(graph, 'remove').mockImplementation((item) => {
      if (item === source) throw new Error('stuck remove')
      if (item === note && noteFailures-- > 0) throw new Error('flaky remove')
      remove(item)
    })

    hostEdit(() => nodesMap(host).delete(String(source.id)))
    hostEdit(() => nodesMap(host).delete(String(note.id)))
    expect(graph._nodes).toEqual([source, note])

    expect(projection.retryFailed(WORKFLOW_ID)).toMatchObject({
      failureCount: 1,
    })
    expect(graph._nodes).toEqual([source])
    expect(projection.hasPendingFailure(WORKFLOW_ID)).toBe(true)
  })

  it('reports which queued frames a retry recovered, once each', () => {
    const { graph, source, note } = buildLiveGraph()
    const { host, hostEdit, projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    const remove = graph.remove.bind(graph)
    let sourceFailures = 2
    vi.spyOn(graph, 'remove').mockImplementation((item) => {
      if (item === source && sourceFailures-- > 0) throw new Error('refused')
      if (item === note) throw new Error('stuck remove')
      remove(item)
    })
    const live = { actor: 'agent:comfy:host', catchUp: false }

    hostEdit(() => nodesMap(host).delete(String(source.id)), {
      ...live,
      opIds: ['op-delete-source'],
    })
    hostEdit(() => nodesMap(host).delete(String(note.id)), {
      ...live,
      opIds: ['op-delete-note'],
    })

    expect(projection.retryFailed(WORKFLOW_ID)).toMatchObject({
      failureCount: 2,
      recovered: [],
    })
    expect(projection.retryFailed(WORKFLOW_ID)).toMatchObject({
      failureCount: 1,
      recovered: [{ opIds: ['op-delete-source'], catchUp: false }],
    })
    expect(graph._nodes).toEqual([note])
    expect(projection.retryFailed(WORKFLOW_ID)).toMatchObject({
      failureCount: 1,
      recovered: [],
    })
  })

  it.for([1, 2])(
    'keeps failed frames queued when retry %i throws',
    (throwAt) => {
      const { graph, source, note } = buildLiveGraph()
      const { host, hostEdit, projection, destroy } = bindAndCatchUp(
        graph,
        structuredClone(graph.serialize()),
      )
      onTestFinished(destroy)
      vi.spyOn(graph, 'remove').mockImplementation(() => {
        throw new Error('remove failed')
      })
      hostEdit(() => nodesMap(host).delete(String(source.id)))
      hostEdit(() => nodesMap(host).delete(String(note.id)))
      expect(projection.hasPendingFailure(WORKFLOW_ID)).toBe(true)

      const apply = LiveGraphApplier.prototype.applyChanges
      let attempt = 0
      vi.spyOn(LiveGraphApplier.prototype, 'applyChanges').mockImplementation(
        function (this: LiveGraphApplier, ...args) {
          if (++attempt === throwAt) throw new Error('retry threw')
          return apply.apply(this, args)
        },
      )
      expect(() => projection.retryFailed(WORKFLOW_ID)).toThrow('retry threw')
      expect(projection.hasPendingFailure(WORKFLOW_ID)).toBe(true)

      vi.mocked(graph.remove).mockRestore()
      expect(projection.retryFailed(WORKFLOW_ID)).toMatchObject({
        failureCount: 0,
      })
      expect(graph._nodes).toEqual([])
      expect(projection.hasPendingFailure(WORKFLOW_ID)).toBe(false)
    },
  )

  it('reports nodes created by a retry that a later retry in the pass throws past', () => {
    const { graph, source, note } = buildLiveGraph()
    const later = createRegisteredNode('TestNote', TestNote)
    graph.add(later)
    const { host, hostEdit, projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    vi.spyOn(graph, 'remove').mockImplementation(() => {
      throw new Error('remove failed')
    })
    hostEdit(() => nodesMap(host).delete(String(source.id)))
    hostEdit(() => nodesMap(host).delete(String(note.id)))

    const apply = LiveGraphApplier.prototype.applyChanges
    let attempt = 0
    vi.spyOn(LiveGraphApplier.prototype, 'applyChanges').mockImplementation(
      function (this: LiveGraphApplier, ...args) {
        if (++attempt === 2) throw new Error('retry threw')
        const result = apply.apply(this, args)
        return attempt === 1
          ? { ...result, createdNodeIds: [toNodeId(3)] }
          : result
      },
    )
    expect(() => projection.retryFailed(WORKFLOW_ID)).toThrow('retry threw')

    vi.mocked(graph.remove).mockRestore()
    expect(projection.retryFailed(WORKFLOW_ID)).toMatchObject({
      createdNodeIds: [toNodeId(3)],
      failureCount: 0,
    })

    vi.spyOn(graph, 'remove').mockImplementationOnce(() => {
      throw new Error('remove failed')
    })
    hostEdit(() => nodesMap(host).delete(String(later.id)))
    expect(projection.hasPendingFailure(WORKFLOW_ID)).toBe(true)
    expect(graph.getNodeById(later.id)).toBe(later)
    expect(projection.retryFailed(WORKFLOW_ID)).toMatchObject({
      createdNodeIds: [],
      failureCount: 0,
    })
    expect(graph.getNodeById(later.id)).toBeFalsy()
    expect(projection.retryFailed(WORKFLOW_ID)).toBeNull()
  })

  it('reports a frame recovered before a later retry in the pass throws', () => {
    const { graph, source, note } = buildLiveGraph()
    const { host, hostEdit, projection, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)
    vi.spyOn(graph, 'remove').mockImplementation(() => {
      throw new Error('remove failed')
    })
    hostEdit(() => nodesMap(host).delete(String(source.id)))
    hostEdit(() => nodesMap(host).delete(String(note.id)))
    vi.mocked(graph.remove).mockRestore()

    const apply = LiveGraphApplier.prototype.applyChanges
    let attempt = 0
    vi.spyOn(LiveGraphApplier.prototype, 'applyChanges').mockImplementation(
      function (this: LiveGraphApplier, ...args) {
        if (++attempt === 2) throw new Error('retry threw')
        return apply.apply(this, args)
      },
    )
    expect(() => projection.retryFailed(WORKFLOW_ID)).toThrow('retry threw')
    expect(graph.getNodeById(source.id)).toBeFalsy()

    const outcome = projection.retryFailed(WORKFLOW_ID)
    expect(outcome).toMatchObject({ failureCount: 0 })
    expect(outcome?.recovered).toHaveLength(2)
    expect(graph._nodes).toEqual([])
    expect(projection.retryFailed(WORKFLOW_ID)).toBeNull()
  })

  it('creates the groups an inserted workflow carries, placed with its nodes', () => {
    const { graph, source, note } = buildLiveGraph()
    source.setSize([200, 100])
    note.setSize([200, 100])
    source.updateArea()
    note.updateArea()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a5e'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [
              {
                id: 1,
                type: 'TestSource',
                pos: [20, 30],
                size: [200, 100],
                widgets_values: [20, 7],
              },
            ],
            groups: [
              { id: 1, title: 'Inserted group', bounding: [0, 10, 300, 200] },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const inserted = graph._nodes.find(
      (node) => node !== source && node !== note,
    )
    const group = graph.groups.find(({ title }) => title === 'Inserted group')
    assert(inserted && group, 'the insertion reached the canvas')
    expect([...inserted.pos]).not.toEqual([20, 30])
    expect([
      group.pos[0] - inserted.pos[0],
      group.pos[1] - inserted.pos[1],
    ]).toEqual([-20, -20])
    expect([...group.size]).toEqual([300, 200])
  })
  it('moves a connected insertion with a new frame as one block', () => {
    const { graph, source, note } = buildLiveGraph()
    source.setSize([200, 100])
    note.setSize([200, 100])
    note.disconnectInput(0)
    note.pos = [8000, 20]
    source.updateArea()
    note.updateArea()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    hostEdit(
      () => {
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a5e'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [
              {
                id: 'inserted-source',
                type: 'TestSource',
                pos: [20, 30],
                size: [200, 100],
                outputs: [{ name: 'image', type: 'IMAGE', links: [] }],
                widgets_values: [20, 7],
              },
            ],
            groups: [
              { id: 1, title: 'Inserted group', bounding: [0, 10, 300, 200] },
            ],
          },
        })
        const insertedId = [...nodesMap(host).keys()].find(
          (id) => id !== String(source.id) && id !== String(note.id),
        )
        assert(insertedId, 'host created the inserted node')
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a5f'.padEnd(32, '0'),
          stamp: [2, HOST_OP.actor],
          op: 'connect',
          link_id: 2,
          from_node: insertedId,
          from_slot: 0,
          to_node: note.id,
          to_slot: 0,
          link_type: 'IMAGE',
        })
      },
      { actor: HOST_OP.actor, catchUp: false },
    )

    const inserted = graph._nodes.find(
      (node) => node !== source && node !== note,
    )
    const group = graph.groups.find(({ title }) => title === 'Inserted group')
    assert(inserted && group, 'the insertion reached the canvas')
    expect([...group.pos]).toEqual([0, 210])
    expect(note.getInputLink(0)?.origin_id).toBe(inserted.id)
    expect([
      group.pos[0] - inserted.pos[0],
      group.pos[1] - inserted.pos[1],
    ]).toEqual([-20, -20])
    expect([...group.size]).toEqual([300, 200])
  })
  it('creates and clears id-less inserted groups whose titles differ only by emoji', () => {
    const { graph, source, note } = buildLiveGraph()
    source.setSize([200, 100])
    note.setSize([200, 100])
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a6a'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [
              {
                id: 1,
                type: 'TestSource',
                pos: [20, 30],
                size: [200, 100],
                widgets_values: [20, 7],
              },
            ],
            groups: [
              { title: 'Stage 😀', bounding: [0, 10, 300, 200] },
              { title: 'Stage 😁', bounding: [0, 10, 300, 200] },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const groupTitles = graph.groups.map(({ title }) => title)
    expect(groupTitles).toHaveLength(2)
    expect(groupTitles).toEqual(
      expect.arrayContaining(['Stage 😀', 'Stage 😁']),
    )
    const inserted = graph._nodes.find(
      (node) => node !== source && node !== note,
    )
    assert(inserted, 'the insertion reached the canvas')
    expect(
      graph.groups.map((group) => [
        group.pos[0] - inserted.pos[0],
        group.pos[1] - inserted.pos[1],
      ]),
    ).toEqual([
      [-20, -20],
      [-20, -20],
    ])

    hostEdit(() =>
      applyHostOp(host, {
        ...HOST_OP,
        op_id: 'c1eb'.padEnd(32, '0'),
        op: 'clear',
        removed_nodes: graph._nodes.map(({ id }) => Number(id)),
      }),
    )

    expect(graph.groups).toEqual([])
  })
  it('keeps a group-only insertion on the existing nodes it frames', () => {
    const { graph, source, note } = buildLiveGraph()
    source.setSize([200, 100])
    note.setSize([200, 100])
    source.updateArea()
    note.updateArea()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a5f'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [],
            groups: [
              { id: 1, title: 'Inserted group', bounding: [0, 10, 300, 200] },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const group = graph.groups.find(({ title }) => title === 'Inserted group')
    assert(group, 'the inserted group reached the canvas')
    expect([...group.pos]).toEqual([0, 10])
    expect([...group.size]).toEqual([300, 200])
    expect([...source.pos]).toEqual([10, 20])
  })
  it('keeps a group around existing nodes in place when the same insertion adds a node', () => {
    const { graph, source, note } = buildLiveGraph()
    source.setSize([200, 100])
    note.setSize([200, 100])
    source.updateArea()
    note.updateArea()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a62'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [
              {
                id: 1,
                type: 'TestSource',
                pos: [20, 30],
                size: [200, 100],
                widgets_values: [20, 7],
              },
            ],
            groups: [
              { id: 1, title: 'Around note', bounding: [380, -20, 240, 160] },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const inserted = graph._nodes.find(
      (node) => node !== source && node !== note,
    )
    const group = graph.groups.find(({ title }) => title === 'Around note')
    assert(inserted && group, 'the insertion reached the canvas')
    expect([...inserted.pos]).not.toEqual([20, 30])
    expect([...group.pos]).toEqual([380, -20])
    expect([...note.pos]).toEqual([400, 20])
  })
  it('keeps every group of a group-only insertion together when one frames existing nodes', () => {
    const { graph, source, note } = buildLiveGraph()
    source.setSize([200, 100])
    note.setSize([200, 100])
    source.updateArea()
    note.updateArea()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a63'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [],
            groups: [
              { id: 1, title: 'Around source', bounding: [0, -20, 240, 160] },
              { id: 2, title: 'Next stage', bounding: [250, 0, 100, 300] },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const positions = Object.fromEntries(
      graph.groups.map((group) => [group.title, [...group.pos]]),
    )
    expect(positions).toEqual({
      'Around source': [0, -20],
      'Next stage': [250, 0],
    })
  })
  it('places a group with the new node it frames by its rendered title', () => {
    const { graph, source, note } = buildLiveGraph()
    source.setSize([200, 100])
    note.setSize([200, 100])
    source.updateArea()
    note.updateArea()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a65'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [
              {
                id: 1,
                type: 'TestSource',
                pos: [20, 30],
                size: [200, 100],
                widgets_values: [20, 7],
              },
            ],
            groups: [
              { id: 1, title: 'Around both', bounding: [0, -20, 300, 95] },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const inserted = graph._nodes.find(
      (node) => node !== source && node !== note,
    )
    const group = graph.groups.find(({ title }) => title === 'Around both')
    assert(inserted && group, 'the insertion reached the canvas')
    expect([...inserted.pos]).not.toEqual([20, 30])
    expect([
      group.pos[0] - inserted.pos[0],
      group.pos[1] - inserted.pos[1],
    ]).toEqual([-20, -50])
  })
  it('moves a new node whose title bar alone would cover an existing node', () => {
    const { graph, source, note } = buildLiveGraph()
    source.setSize([200, 100])
    note.setSize([200, 100])
    source.updateArea()
    note.updateArea()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    const existingBodyBottom = source.pos[1] + source.size[1]
    const gapThatClearsTheBodiesOnly = 10
    expect(gapThatClearsTheBodiesOnly).toBeLessThan(LiteGraph.NODE_TITLE_HEIGHT)

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a66'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [
              {
                id: 1,
                type: 'TestSource',
                pos: [10, existingBodyBottom + gapThatClearsTheBodiesOnly],
                size: [200, 100],
                widgets_values: [20, 7],
              },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const inserted = graph._nodes.find(
      (node) => node !== source && node !== note,
    )
    assert(inserted, 'the insertion reached the canvas')
    expect([...inserted.pos]).toEqual([10, 230])
  })
  it('moves a new node clear of an existing node that moved since the last frame', () => {
    const { graph, source, note } = buildLiveGraph()
    source.setSize([200, 100])
    note.setSize([200, 100])
    source.updateArea()
    note.updateArea()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    source.pos = [680, 20]

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a67'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [
              {
                id: 1,
                type: 'TestSource',
                pos: [10, 20],
                size: [200, 100],
                widgets_values: [20, 7],
              },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const inserted = graph._nodes.find(
      (node) => node !== source && node !== note,
    )
    assert(inserted, 'the insertion reached the canvas')
    expect(renderedBoxesOverlap(inserted, source)).toBe(false)
  })
  it('uses the cached width of a collapsed existing node without a canvas context', () => {
    const { graph, source, note } = buildLiveGraph()
    source.setSize([240, 100])
    source.flags.collapsed = true
    note.pos = [1000, 20]
    source.updateArea()
    note.updateArea()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    source._collapsed_width = 200
    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a68'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [
              {
                id: 1,
                type: 'TestSource',
                pos: [100, 20],
                size: [200, 100],
                widgets_values: [20, 7],
              },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const inserted = graph._nodes.find(
      (node) => node !== source && node !== note,
    )
    assert(inserted, 'the insertion reached the canvas')
    expect([...inserted.pos]).not.toEqual([100, 20])
  })
  it('keeps a group clear of a new collapsed node it only overlaps unrendered', () => {
    LiteGraph.vueNodesMode = true
    onTestFinished(() => {
      LiteGraph.vueNodesMode = false
    })
    const { graph, source, note } = buildLiveGraph()
    source.setSize([200, 100])
    note.pos = [1000, 20]
    note.setSize([200, 100])
    source.updateArea()
    note.updateArea()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a66'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [
              {
                id: 1,
                type: 'TestSource',
                pos: [20, 30],
                size: [200, 100],
                flags: { collapsed: true },
                widgets_values: [20, 7],
              },
            ],
            groups: [
              { id: 1, title: 'Around source', bounding: [100, -20, 300, 200] },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const inserted = graph._nodes.find(
      (node) => node !== source && node !== note,
    )
    const group = graph.groups.find(({ title }) => title === 'Around source')
    assert(inserted && group, 'the insertion reached the canvas')
    expect([...inserted.pos]).not.toEqual([20, 30])
    expect([...group.pos]).toEqual([100, -20])
  })
  it('places a group with a new collapsed node it frames by its rendered title width', () => {
    const { graph, source, note } = buildLiveGraph()
    source.setSize([200, 100])
    note.pos = [1000, 20]
    note.setSize([200, 100])
    source.updateArea()
    note.updateArea()
    const ctx = measuringContext(400)
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
      {
        getCanvas: () =>
          fromPartial<LGraphCanvas>({
            ctx,
            emitBeforeChange: () => {},
            emitAfterChange: () => {},
            setDirty: () => {},
          }),
      },
    )
    onTestFinished(destroy)

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a67'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [
              {
                id: 1,
                type: 'TestSource',
                pos: [20, 30],
                size: [200, 100],
                flags: { collapsed: true },
                widgets_values: [20, 7],
              },
            ],
            groups: [
              { id: 1, title: 'Around both', bounding: [100, -20, 300, 200] },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const inserted = graph._nodes.find(
      (node) => node !== source && node !== note,
    )
    const group = graph.groups.find(({ title }) => title === 'Around both')
    assert(inserted && group, 'the insertion reached the canvas')
    expect([...inserted.pos]).not.toEqual([20, 30])
    expect([
      group.pos[0] - inserted.pos[0],
      group.pos[1] - inserted.pos[1],
    ]).toEqual([80, -50])
  })
  it('keeps a group-only insertion on existing nodes that have not been drawn yet', () => {
    const { graph, source, note } = buildLiveGraph()
    source.pos = [1000, 500]
    source.setSize([200, 100])
    note.setSize([200, 100])
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a68'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [],
            groups: [
              { id: 1, title: 'Around source', bounding: [990, 460, 240, 160] },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const group = graph.groups.find(({ title }) => title === 'Around source')
    assert(group, 'the inserted group reached the canvas')
    expect([...group.pos]).toEqual([990, 460])
  })
  it('keeps a group on a collapsed node it frames as rendered', () => {
    const { graph, source, note } = buildLiveGraph()
    source.setSize([600, 100])
    note.pos = [1000, 20]
    source.collapse(true)
    const context = measuringContext(400)
    source.updateArea(context)
    note.updateArea()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a64'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [],
            groups: [
              {
                id: 1,
                title: 'Around collapsed',
                bounding: [150, -20, 200, 60],
              },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const group = graph.groups.find(({ title }) => title === 'Around collapsed')
    assert(group, 'the inserted group reached the canvas')
    expect([...group.pos]).toEqual([150, -20])
  })
  it('places a group-only insertion that frames no node clear of the rendered top of the canvas content', () => {
    const { graph, source, note } = buildLiveGraph()
    source.setSize([200, 100])
    note.setSize([200, 100])
    source.updateArea()
    note.updateArea()
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a60'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [],
            groups: [
              {
                id: 1,
                title: 'Inserted group',
                bounding: [150, -200, 100, 300],
              },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const group = graph.groups.find(({ title }) => title === 'Inserted group')
    assert(group, 'the inserted group reached the canvas')
    const gutter = 80
    const groupHeight = 300
    expect([...group.pos]).toEqual([
      150,
      source.pos[1] - LiteGraph.NODE_TITLE_HEIGHT - gutter - groupHeight,
    ])
  })
  it('places a group-only insertion clear of the groups already on the canvas', () => {
    const graph = new LGraph()
    const existing = new LiteGraph.LGraphGroup('Existing group')
    existing.pos = [0, 10]
    existing.size = [300, 200]
    graph.add(existing)
    const { host, hostEdit, destroy } = bindAndCatchUp(
      graph,
      structuredClone(graph.serialize()),
    )
    onTestFinished(destroy)

    hostEdit(
      () =>
        applyHostOp(host, {
          ...HOST_OP,
          op_id: '1a61'.padEnd(32, '0'),
          op: 'insert_workflow',
          workflow: {
            nodes: [],
            groups: [
              { id: 1, title: 'Inserted group', bounding: [0, 10, 300, 200] },
            ],
          },
        }),
      { actor: HOST_OP.actor, catchUp: false },
    )

    const group = graph.groups.find(({ title }) => title === 'Inserted group')
    assert(group, 'the inserted group reached the canvas')
    expect([...group.pos]).toEqual([0, 290])
  })
})

describe('AgentCrdtProjection document links held for a waiting local edit', () => {
  function heldInput(note: LGraphNode) {
    return { nodeId: String(note.id), inputName: 'image' }
  }

  function heldScenario() {
    const { graph, source, note } = buildLiveGraph()
    let holding = false
    const bound = bindAndCatchUp(graph, structuredClone(graph.serialize()), {
      holdsLocalLink: ({ nodeId, inputName }) =>
        holding && nodeId === String(note.id) && inputName === 'image',
    })
    onTestFinished(bound.destroy)
    const seeded = String(note.inputs[0].link)
    const other = createRegisteredNode('TestSource', TestSource)
    graph.add(other)
    const local = other.connect(0, note, 0)
    assert(local, 'local link connects')
    holding = true
    bound.hostEdit(() => {
      linksMap(bound.host).delete(seeded)
      linksMap(bound.host).set('50', [50, source.id, 0, note.id, 0, 'IMAGE'])
    })
    expect(note.inputs[0].link).toBe(local.id)
    return {
      ...bound,
      graph,
      note,
      local,
      release: () => {
        holding = false
      },
    }
  }

  it('reads a held document link again once the waiting edit ends', () => {
    const { projection, note, release } = heldScenario()
    release()

    expect(
      projection.replayHeldLinks(WORKFLOW_ID, heldInput(note)),
    ).toMatchObject({
      applied: true,
      failureCount: 0,
    })
    expect(note.inputs[0].link).toBe(50)
  })

  it('does not revive a held link the document has since removed', () => {
    const { host, hostEdit, projection, note, local, release } = heldScenario()
    hostEdit(() => {
      linksMap(host).delete('50')
    })
    release()

    expect(projection.replayHeldLinks(WORKFLOW_ID, heldInput(note))).toBeNull()
    expect(note.inputs[0].link).toBe(local.id)
  })

  it('keeps holding a link whose edit is still waiting', () => {
    const { projection, note, local, release } = heldScenario()

    projection.replayHeldLinks(WORKFLOW_ID, heldInput(note))
    expect(note.inputs[0].link).toBe(local.id)

    release()
    projection.replayHeldLinks(WORKFLOW_ID, heldInput(note))
    expect(note.inputs[0].link).toBe(50)
  })

  it('restores a held link when the waiting edit is rejected', () => {
    const { projection, note, local, release } = heldScenario()
    release()

    projection.revertRejected(WORKFLOW_ID, [
      fromPartial<Op>({
        op: 'connect',
        op_id: 'rejected-connect',
        link_id: Number(local.id),
        to_node: note.id,
        to_slot: 0,
      }),
    ])

    expect(note.inputs[0].link).toBe(50)
  })

  it('replays only the held links of the input whose edit ended', () => {
    const { projection, note, local, release } = heldScenario()
    release()

    expect(
      projection.replayHeldLinks(WORKFLOW_ID, {
        nodeId: String(note.id),
        inputName: 'other',
      }),
    ).toBeNull()
    expect(note.inputs[0].link).toBe(local.id)

    projection.replayHeldLinks(WORKFLOW_ID, heldInput(note))
    expect(note.inputs[0].link).toBe(50)
  })

  it('leaves a held link alone while a newer local edit owns its input', () => {
    const { projection, note, local, release } = heldScenario()
    release()

    expect(
      projection.replayHeldLinks(
        WORKFLOW_ID,
        heldInput(note),
        (nodeId, slot) => nodeId === String(note.id) && slot === 0,
      ),
    ).toBeNull()
    expect(note.inputs[0].link).toBe(local.id)
  })

  it('does not restore a document link over a newer local edit on rejection', () => {
    const { projection, note, local, release } = heldScenario()
    release()

    projection.revertRejected(
      WORKFLOW_ID,
      [
        fromPartial<Op>({
          op: 'connect',
          op_id: 'rejected-connect',
          link_id: 999,
          to_node: note.id,
          to_slot: 0,
        }),
      ],
      (nodeId, slot) => nodeId === String(note.id) && slot === 0,
    )

    expect(note.inputs[0].link).toBe(local.id)
  })

  it('replays no held or document link for a rejected grow without a slot', () => {
    const { projection, note, local, release } = heldScenario()
    release()

    projection.revertRejected(WORKFLOW_ID, [
      fromPartial<Op>({
        op: 'connect',
        op_id: 'rejected-grow',
        link_id: 999,
        to_node: note.id,
        to_slot: null,
        grow: { name: 'image_2', type: 'IMAGE' },
      }),
    ])

    expect(note.inputs[0].link).toBe(local.id)
  })

  it('forgets held links on a lineage reset', () => {
    const { projection, note, release } = heldScenario()
    projection.replaceOnNextFrame(WORKFLOW_ID)
    release()

    expect(projection.replayHeldLinks(WORKFLOW_ID, heldInput(note))).toBeNull()
  })
})
