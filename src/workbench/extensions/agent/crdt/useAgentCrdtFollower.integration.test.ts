import { applyOps, mint, readSchemaVersion } from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ExportedSubgraph } from '@comfyorg/graph-model/serialisation'
import type {
  DocResetData,
  DocSubscribedData,
  DocUpdateData,
} from '@comfyorg/ingest-types'
import { render } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref, shallowRef } from 'vue'
import * as Y from 'yjs'

import {
  LGraph,
  LGraphGroup,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { createFakeAgentSocket } from './__fixtures__/agentSocket'
import {
  DOC_HOST_MINTED_SINK_UPDATE_B64,
  DOC_HOST_MULTI_PLAYER_VERSION,
  DOC_HOST_SCHEMA_VERSION,
} from './__fixtures__/docHostMintedSink'
import { encodeBase64 } from './docFrameClient'
import type { GraphOperation } from './graphOperations'
import { mintWireOps } from './opEnvelope'
import { useAgentCrdtFollower } from './useAgentCrdtFollower'

const sent: string[] = []

const WORKFLOW_ID = 'wf-late-graph'

class SinkNode extends LGraphNode {
  constructor(title?: string) {
    super(title ?? 'Sink', 'Sink')
  }
}

class PipeNode extends LGraphNode {
  constructor(title?: string) {
    super(title ?? 'Pipe', 'Pipe')
    this.addInput('in', 'INT')
    this.addOutput('out', 'INT')
  }
}

function restoredNode(graph: LGraph, type: string, id: number): LGraphNode {
  const node = LiteGraph.createNode(type)!
  node.id = toNodeId(id)
  graph.add(node)
  return node
}

const HOST_ID = 10

/** A restored root graph holding one subgraph host over `interiors`. */
function restoredSubgraphHost(interiors: readonly [string, number][]) {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({ rootGraph: graph })
  graph.subgraphs.set(subgraph.id, subgraph)
  for (const [type, id] of interiors) restoredNode(subgraph, type, id)
  const host = createTestSubgraphNode(subgraph, { id: HOST_ID })
  graph.add(host)
  return { graph, subgraph, host }
}

/**
 * The document tab B left: the same host and definition, with only the
 * interior nodes `keep` names and the interior links `keepLinks` names.
 */
function mintWithInteriors(
  host: SubgraphNode,
  keep: readonly number[],
  keepLinks: readonly number[] = [],
) {
  const definition = host.subgraph.asSerialisable()
  definition.nodes = definition.nodes.filter((node) =>
    keep.includes(Number(node.id)),
  )
  definition.links = definition.links?.filter((link) =>
    keepLinks.includes(link.id),
  )
  return mint(
    {
      nodes: [{ id: HOST_ID, type: host.type }],
      links: [],
      definitions: { subgraphs: [definition] },
    },
    { types: {} },
  )
}

/** `definition` with interior link `from` renamed to `to` everywhere. */
function renumberLink(
  definition: ExportedSubgraph,
  from: number,
  to: number,
): ExportedSubgraph {
  const rename = (id: number | null | undefined) => (id === from ? to : id)
  return {
    ...definition,
    inputs: definition.inputs?.map((input) => ({
      ...input,
      linkIds: input.linkIds?.map((id) => rename(id) ?? id),
    })),
    nodes: definition.nodes?.map((node) => ({
      ...node,
      inputs: node.inputs?.map((input) => ({
        ...input,
        link: rename(input.link) ?? null,
      })),
      outputs: node.outputs?.map((output) => ({
        ...output,
        links: output.links?.map((id) => rename(id) ?? id),
      })),
    })),
    links: definition.links?.map((link) => ({ ...link, id: rename(link.id)! })),
  }
}

function mintHost(host: SubgraphNode, definition: ExportedSubgraph) {
  return mint(
    {
      nodes: [{ id: HOST_ID, type: host.type }],
      links: [],
      definitions: { subgraphs: [definition] },
    },
    { types: {} },
  )
}

/** Applies `operations` to `doc` as tab B would, through the real applier. */
function applyAsTabB(doc: Y.Doc, operations: GraphOperation[]): void {
  const ops = mintWireOps(operations, { actor: 'tab-b', baseVersion: 4 })
  expect(applyOps(doc, ops).outcomes.map((outcome) => outcome.outcome)).toEqual(
    ops.map(() => 'applied'),
  )
}

/** Deletes interior link `linkId` from `doc`'s copy of `definitionId`. */
function deleteInteriorLink(
  doc: Y.Doc,
  definitionId: string,
  linkId: number,
): void {
  const definition = doc.getMap<unknown>('definitions').get(definitionId)
  if (!(definition instanceof Y.Map)) throw new Error('no definition')
  const links = definition.get('links')
  if (!(links instanceof Y.Map) || !links.has(String(linkId)))
    throw new Error('no interior link')
  links.delete(String(linkId))
}

function liveNodeIds(graph: LGraph): number[] {
  return graph._nodes.map((node) => Number(node.id)).sort((a, b) => a - b)
}

let agentSocket = createFakeAgentSocket()

function deliver(type: string, data: unknown): void {
  agentSocket.receive(type, data)
}

describe('useAgentCrdtFollower over a live graph', () => {
  beforeEach(() => {
    sent.length = 0
    vi.stubGlobal('WebSocket', { OPEN: 1 })
    useAgentPanelStore().enabled = true
    LiteGraph.registerNodeType('Sink', SinkNode)
    LiteGraph.registerNodeType('Pipe', PipeNode)
    agentSocket = createFakeAgentSocket()
    agentSocket.send.mockImplementation((frame) => {
      sent.push(frame)
      return true
    })
  })

  it('applies a frame delivered before the graph existed once the graph appears', async () => {
    const graph = shallowRef<LGraph | null>(null)
    const host = mint(
      { nodes: [{ id: 99, type: 'Sink' }], links: [] },
      { types: {} },
    )
    const view = render(
      defineComponent({
        setup() {
          useAgentCrdtFollower(ref(WORKFLOW_ID), {
            transport: agentSocket.transport,
            getGraph: () => graph.value,
          })
          return () => null
        },
      }),
      { global: { plugins: [getActivePinia()!] } },
    )

    try {
      deliver('doc_subscribed', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        seq: 1,
        lineage_seq: 1,
      } satisfies DocSubscribedData)
      deliver('doc_update', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        seq: 1,
        lineage_seq: 1,
        update_b64: encodeBase64(Y.encodeStateAsUpdate(host)),
      } satisfies DocUpdateData)

      graph.value = new LGraph()
      await nextTick()

      expect(graph.value.getNodeById(toNodeId(99))?.type).toBe('Sink')
    } finally {
      view.unmount()
      host.destroy()
    }
  })

  it(`projects a document minted by the cloud doc-host (comfy-multi-player ${DOC_HOST_MULTI_PLAYER_VERSION})`, async () => {
    const hostDoc = new Y.Doc()
    Y.applyUpdate(
      hostDoc,
      Uint8Array.from(atob(DOC_HOST_MINTED_SINK_UPDATE_B64), (char) =>
        char.charCodeAt(0),
      ),
    )
    expect(readSchemaVersion(hostDoc)).toBe(DOC_HOST_SCHEMA_VERSION)
    hostDoc.destroy()

    const graph = shallowRef<LGraph | null>(new LGraph())
    const view = render(
      defineComponent({
        setup() {
          useAgentCrdtFollower(ref(WORKFLOW_ID), {
            transport: agentSocket.transport,
            getGraph: () => graph.value,
          })
          return () => null
        },
      }),
      { global: { plugins: [getActivePinia()!] } },
    )

    try {
      deliver('doc_subscribed', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        seq: 1,
        lineage_seq: 1,
      } satisfies DocSubscribedData)
      deliver('doc_update', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        seq: 1,
        lineage_seq: 1,
        update_b64: DOC_HOST_MINTED_SINK_UPDATE_B64,
      } satisfies DocUpdateData)
      await nextTick()

      expect(graph.value?.getNodeById(toNodeId(99))?.type).toBe('Sink')
    } finally {
      view.unmount()
    }
  })

  it('sends a held edit once an empty reset is acknowledged while its projection still cannot retry', async () => {
    const failingGraph = new LGraph()
    vi.spyOn(failingGraph, 'add').mockImplementation(() => {
      throw new Error('custom node failed to construct')
    })
    const graph = shallowRef<LGraph | null>(failingGraph)
    const host = mint(
      { nodes: [{ id: 99, type: 'Sink' }], links: [] },
      { types: {} },
    )
    const recoveredHost = mint(
      { nodes: [{ id: 7, type: 'Sink' }], links: [] },
      { types: {} },
    )
    let follower!: ReturnType<typeof useAgentCrdtFollower>
    const view = render(
      defineComponent({
        setup() {
          follower = useAgentCrdtFollower(ref(WORKFLOW_ID), {
            transport: agentSocket.transport,
            getGraph: () => graph.value,
          })
          return () => null
        },
      }),
      { global: { plugins: [getActivePinia()!] } },
    )
    const sentOps = () =>
      sent.filter((frame) => JSON.parse(frame).type === 'doc_ops')

    try {
      agentSocket.open()
      deliver('doc_subscribed', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        seq: 1,
        lineage_seq: 1,
      } satisfies DocSubscribedData)
      deliver('doc_update', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        seq: 1,
        lineage_seq: 1,
        update_b64: encodeBase64(Y.encodeStateAsUpdate(host)),
      } satisfies DocUpdateData)
      expect(follower.status.value.canvasMayBeStale).toBe(true)

      graph.value = null
      agentSocket.drop()
      agentSocket.open()
      deliver('doc_reset', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        seq: 0,
        lineage_seq: 2,
      } satisfies DocResetData)

      follower.enqueueHumanOperations([
        { op: 'set_widget', node_id: '99', widget: 'cfg', value: 4.5 },
      ])
      await Promise.resolve()
      vi.advanceTimersByTime(10_000)
      expect(sentOps()).toHaveLength(0)

      deliver('doc_subscribed', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        seq: 0,
        lineage_seq: 2,
      } satisfies DocSubscribedData)

      expect(sentOps()).toHaveLength(1)
      expect(follower.status.value.canvasMayBeStale).toBe(true)

      graph.value = new LGraph()
      deliver('doc_update', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        seq: 1,
        lineage_seq: 2,
        update_b64: encodeBase64(Y.encodeStateAsUpdate(recoveredHost)),
      } satisfies DocUpdateData)

      expect(graph.value.getNodeById(toNodeId(7))?.type).toBe('Sink')
      expect(follower.status.value.canvasMayBeStale).toBe(false)
    } finally {
      view.unmount()
      host.destroy()
      recoveredHost.destroy()
    }
  })

  describe('BE-29908: reopening a tab after another tab edited the document', () => {
    // Tab A restores its saved canvas on reload, subscribes with an empty
    // replica, and catches up on the whole document tab B left at seq 5. The
    // catch-up is a `merge`, so what tab B deleted survives on tab A's canvas.
    function reopen(graph: LGraph, host: Y.Doc) {
      let follower!: ReturnType<typeof useAgentCrdtFollower>
      const view = render(
        defineComponent({
          setup() {
            follower = useAgentCrdtFollower(ref(WORKFLOW_ID), {
              transport: agentSocket.transport,
              getGraph: () => graph,
            })
            return () => null
          },
        }),
        { global: { plugins: [getActivePinia()!] } },
      )
      agentSocket.open()
      deliver('doc_subscribed', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        seq: 5,
        lineage_seq: 1,
      } satisfies DocSubscribedData)
      deliver('doc_update', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        seq: 5,
        lineage_seq: 1,
        update_b64: encodeBase64(Y.encodeStateAsUpdate(host)),
      } satisfies DocUpdateData)
      return { follower, view }
    }

    it('reports a sequence below the document when tab B deleted a node the restored canvas still holds', () => {
      const graph = new LGraph()
      restoredNode(graph, 'Sink', 7)
      restoredNode(graph, 'Sink', 99)
      const host = mint(
        {
          nodes: [
            { id: 7, type: 'Sink' },
            { id: 99, type: 'Sink' },
            { id: 100, type: 'Sink' },
          ],
          links: [],
        },
        { types: {} },
      )
      applyAsTabB(host, [
        { op: 'delete_node', node_id: '7', removed_links: [] },
      ])
      const { follower, view } = reopen(graph, host)

      try {
        expect(liveNodeIds(graph)).toEqual([7, 99, 100])
        expect(follower.status.value.canvasMayBeStale).toBe(false)
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBe(4)
      } finally {
        view.unmount()
        host.destroy()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043062704
    it('withholds the sequence when the restored canvas holds a link the document never held', () => {
      const graph = new LGraph()
      const source = restoredNode(graph, 'Pipe', 1)
      const target = restoredNode(graph, 'Pipe', 2)
      source.connect(0, target, 0)
      expect(graph.links.size).toBe(1)
      const host = mint(
        {
          nodes: [
            { id: 1, type: 'Pipe' },
            { id: 2, type: 'Pipe' },
          ],
          links: [],
        },
        { types: {} },
      )
      const { follower, view } = reopen(graph, host)

      try {
        expect(liveNodeIds(graph)).toEqual([1, 2])
        expect(graph.links.size).toBe(1)
        expect(follower.status.value.canvasMayBeStale).toBe(false)
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBeNull()
      } finally {
        view.unmount()
        host.destroy()
      }
    })

    it('reports a sequence below the document when tab B deleted a subgraph interior node the restored canvas still holds', () => {
      const { graph, subgraph, host } = restoredSubgraphHost([
        ['Sink', 7],
        ['Sink', 99],
      ])
      const doc = mintWithInteriors(host, [7, 99])
      applyAsTabB(doc, [
        {
          op: 'delete_node',
          path: [String(HOST_ID)],
          node_id: '7',
          removed_links: [],
        },
      ])
      const { follower, view } = reopen(graph, doc)

      try {
        expect(liveNodeIds(graph)).toEqual([HOST_ID])
        expect(liveNodeIds(subgraph)).toEqual([7, 99])
        expect(follower.status.value.canvasMayBeStale).toBe(false)
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBe(4)
      } finally {
        view.unmount()
        doc.destroy()
      }
    })

    it('reports a sequence below the document when tab B deleted a subgraph interior link the restored canvas still holds', () => {
      const { graph, subgraph, host } = restoredSubgraphHost([
        ['Pipe', 1],
        ['Pipe', 2],
      ])
      const link = subgraph
        .getNodeById(toNodeId(1))!
        .connect(0, subgraph.getNodeById(toNodeId(2)), 0)!
      expect(subgraph.links.size).toBe(1)
      const doc = mintWithInteriors(host, [1, 2], [Number(link.id)])
      deleteInteriorLink(doc, subgraph.id, Number(link.id))
      const { follower, view } = reopen(graph, doc)

      try {
        expect(liveNodeIds(subgraph)).toEqual([1, 2])
        expect(subgraph.links.size).toBe(1)
        expect(follower.status.value.canvasMayBeStale).toBe(false)
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBe(4)
      } finally {
        view.unmount()
        doc.destroy()
      }
    })

    it('reports the sequence when the restored subgraph interior matches the document', () => {
      const { graph, subgraph, host } = restoredSubgraphHost([
        ['Pipe', 1],
        ['Pipe', 2],
      ])
      const link = subgraph
        .getNodeById(toNodeId(1))!
        .connect(0, subgraph.getNodeById(toNodeId(2)), 0)
      const doc = mintWithInteriors(host, [1, 2], [Number(link!.id)])
      const { follower, view } = reopen(graph, doc)

      try {
        expect(liveNodeIds(subgraph)).toEqual([1, 2])
        expect(subgraph.links.size).toBe(1)
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBe(5)
      } finally {
        view.unmount()
        doc.destroy()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5042574497
    it('reports the sequence when the canvas holds a subgraph input link under another id', () => {
      const graph = new LGraph()
      const subgraph = createTestSubgraph({
        rootGraph: graph,
        inputs: [{ name: 'in', type: 'INT' }],
      })
      graph.subgraphs.set(subgraph.id, subgraph)
      const pipe = restoredNode(subgraph, 'Pipe', 21)
      subgraph.inputNode.slots[0].connect(pipe.inputs[0], pipe)
      const host = createTestSubgraphNode(subgraph, { id: HOST_ID })
      graph.add(host)
      const [live] = [...subgraph.links.values()]
      const doc = mintHost(
        host,
        renumberLink(subgraph.asSerialisable(), Number(live.id), 500),
      )
      const { follower, view } = reopen(graph, doc)

      try {
        expect([...subgraph.links.keys()]).toEqual([live.id])
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBe(5)
      } finally {
        view.unmount()
        doc.destroy()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5042574497
    it('reports the sequence when the canvas renumbered an interior link id', () => {
      const { graph, subgraph, host } = restoredSubgraphHost([
        ['Pipe', 21],
        ['Pipe', 22],
      ])
      const live = subgraph
        .getNodeById(toNodeId(21))!
        .connect(0, subgraph.getNodeById(toNodeId(22)), 0)!
      const doc = mintHost(
        host,
        renumberLink(subgraph.asSerialisable(), Number(live.id), 300),
      )
      const { follower, view } = reopen(graph, doc)

      try {
        expect([...subgraph.links.keys()]).toEqual([live.id])
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBe(5)
      } finally {
        view.unmount()
        doc.destroy()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043062704
    it('withholds the sequence when the canvas holds a node the document never held', () => {
      const graph = new LGraph()
      restoredNode(graph, 'Sink', 7)
      restoredNode(graph, 'Sink', 99)
      const host = mint(
        { nodes: [{ id: 99, type: 'Sink' }], links: [] },
        { types: {} },
      )
      const { follower, view } = reopen(graph, host)

      try {
        expect(liveNodeIds(graph)).toEqual([7, 99])
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBeNull()
      } finally {
        view.unmount()
        host.destroy()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043062704
    it('withholds the sequence when the user adds a group the document cannot hold yet', () => {
      const graph = new LGraph()
      restoredNode(graph, 'Sink', 99)
      const host = mint(
        { nodes: [{ id: 99, type: 'Sink' }], links: [] },
        { types: {} },
      )
      const { follower, view } = reopen(graph, host)

      try {
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBe(5)
        graph.add(new LGraphGroup('Local group'))
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBeNull()
      } finally {
        view.unmount()
        host.destroy()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043062704
    it('withholds the sequence when the user adds a node inside a subgraph two hosts share', () => {
      const { graph, subgraph, host } = restoredSubgraphHost([['Sink', 99]])
      graph.add(createTestSubgraphNode(subgraph, { id: HOST_ID + 1 }))
      const definition = subgraph.asSerialisable()
      const doc = mint(
        {
          nodes: [
            { id: HOST_ID, type: host.type },
            { id: HOST_ID + 1, type: host.type },
          ],
          links: [],
          definitions: { subgraphs: [definition] },
        },
        { types: {} },
      )
      const { follower, view } = reopen(graph, doc)

      try {
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBe(5)
        restoredNode(subgraph, 'Sink', 7)
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBeNull()
      } finally {
        view.unmount()
        doc.destroy()
      }
    })

    it('withholds the sequence when the canvas holds an interior link the document never held', () => {
      const { graph, subgraph, host } = restoredSubgraphHost([
        ['Pipe', 1],
        ['Pipe', 2],
      ])
      subgraph
        .getNodeById(toNodeId(1))!
        .connect(0, subgraph.getNodeById(toNodeId(2)), 0)
      const doc = mintWithInteriors(host, [1, 2])
      const { follower, view } = reopen(graph, doc)

      try {
        expect(subgraph.links.size).toBe(1)
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBeNull()
      } finally {
        view.unmount()
        doc.destroy()
      }
    })

    // A deletion the document recorded outranks a local edit it cannot see:
    // seeding would write the deleted node back for every replica.
    it('reports a sequence below the document when the canvas holds both a deleted interior node and a local group', () => {
      const { graph, subgraph, host } = restoredSubgraphHost([
        ['Sink', 7],
        ['Sink', 99],
      ])
      const doc = mintWithInteriors(host, [7, 99])
      applyAsTabB(doc, [
        {
          op: 'delete_node',
          path: [String(HOST_ID)],
          node_id: '7',
          removed_links: [],
        },
      ])
      const { follower, view } = reopen(graph, doc)

      try {
        graph.add(new LGraphGroup('Local group'))
        expect(liveNodeIds(subgraph)).toEqual([7, 99])
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBe(4)
      } finally {
        view.unmount()
        doc.destroy()
      }
    })

    /**
     * Sends `operations` as this tab's own edit, applies the batch to `doc`
     * as the host would, and delivers the ack and the host's echo at `seq`.
     */
    async function applyAsThisTab(
      follower: ReturnType<typeof useAgentCrdtFollower>,
      doc: Y.Doc,
      operations: GraphOperation[],
      seq: number,
    ): Promise<void> {
      const before = sent.length
      follower.enqueueHumanOperations(operations)
      await Promise.resolve()
      vi.advanceTimersByTime(1_000)
      const frame = sent
        .slice(before)
        .map((raw) => JSON.parse(raw))
        .find((parsed) => parsed.type === 'doc_ops')
      expect(frame).toBeDefined()
      const ops = frame.data.ops
      const stateBefore = Y.encodeStateVector(doc)
      expect(
        applyOps(doc, ops).outcomes.map((outcome) => outcome.outcome),
      ).toEqual(ops.map(() => 'applied'))
      const opIds = ops.map((op: { op_id: string }) => op.op_id)
      deliver('doc_ops_result', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        seq,
        lineage_seq: 1,
        applied: opIds,
        skipped: [],
      })
      deliver('doc_update', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        seq,
        lineage_seq: 1,
        update_b64: encodeBase64(Y.encodeStateAsUpdate(doc, stateBefore)),
        actor: ops[0].actor,
        op_ids: opIds,
      } satisfies DocUpdateData)
    }

    /** Delivers tab B's `operations` on `doc` as a live frame at `seq`. */
    function deliverFromTabB(
      doc: Y.Doc,
      operations: GraphOperation[],
      seq: number,
    ): void {
      const stateBefore = Y.encodeStateVector(doc)
      applyAsTabB(doc, operations)
      deliver('doc_update', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        seq,
        lineage_seq: 1,
        update_b64: encodeBase64(Y.encodeStateAsUpdate(doc, stateBefore)),
        actor: 'tab-b',
      } satisfies DocUpdateData)
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043622059
    describe('after this tab deletes an entity and undo restores it with no op', () => {
      /** A subgraph whose interior Pipe 21 is fed from the subgraph input. */
      function inputFedInterior() {
        const graph = new LGraph()
        restoredNode(graph, 'Sink', 99)
        const subgraph = createTestSubgraph({
          rootGraph: graph,
          inputs: [{ name: 'in', type: 'INT' }],
        })
        graph.subgraphs.set(subgraph.id, subgraph)
        const pipe = restoredNode(subgraph, 'Pipe', 21)
        subgraph.inputNode.slots[0].connect(pipe.inputs[0], pipe)
        const host = createTestSubgraphNode(subgraph, { id: HOST_ID })
        graph.add(host)
        const doc = mint(
          {
            nodes: [
              { id: HOST_ID, type: host.type },
              { id: 99, type: 'Sink' },
            ],
            links: [],
            definitions: { subgraphs: [subgraph.asSerialisable()] },
          },
          { types: {} },
        )
        return { graph, subgraph, doc }
      }

      it('withholds the sequence when the restored interior node is fed from the subgraph input', async () => {
        const { graph, subgraph, doc } = inputFedInterior()
        const { follower, view } = reopen(graph, doc)

        try {
          expect(follower.appliedDocSequence(WORKFLOW_ID)).toBe(5)
          const [link] = [...subgraph.links.values()]
          await applyAsThisTab(
            follower,
            doc,
            [
              {
                op: 'delete_node',
                path: [String(HOST_ID)],
                node_id: '21',
                removed_links: [Number(link.id)],
              },
            ],
            6,
          )
          expect(liveNodeIds(subgraph)).toEqual([21])
          expect(subgraph.links.size).toBe(1)
          expect(follower.appliedDocSequence(WORKFLOW_ID)).toBeNull()

          deliverFromTabB(
            doc,
            [{ op: 'delete_node', node_id: '99', removed_links: [] }],
            7,
          )
          expect(liveNodeIds(graph)).toEqual([HOST_ID])
          expect(follower.appliedDocSequence(WORKFLOW_ID)).toBeNull()
        } finally {
          view.unmount()
          doc.destroy()
        }
      })

      it('withholds the sequence when the restored node is a nested subgraph', async () => {
        const graph = new LGraph()
        const outer = createTestSubgraph({ rootGraph: graph })
        const inner = createTestSubgraph({ rootGraph: graph })
        graph.subgraphs.set(outer.id, outer)
        graph.subgraphs.set(inner.id, inner)
        restoredNode(inner, 'Sink', 41)
        outer.add(createTestSubgraphNode(inner, { id: 30, parentGraph: outer }))
        restoredNode(outer, 'Sink', 31)
        const host = createTestSubgraphNode(outer, { id: HOST_ID })
        graph.add(host)
        const doc = mint(
          {
            nodes: [{ id: HOST_ID, type: host.type }],
            links: [],
            definitions: {
              subgraphs: [outer.asSerialisable(), inner.asSerialisable()],
            },
          },
          { types: {} },
        )
        const { follower, view } = reopen(graph, doc)

        try {
          expect(follower.appliedDocSequence(WORKFLOW_ID)).toBe(5)
          await applyAsThisTab(
            follower,
            doc,
            [
              {
                op: 'delete_node',
                path: [String(HOST_ID)],
                node_id: '30',
                removed_links: [],
              },
            ],
            6,
          )
          expect(liveNodeIds(outer)).toEqual([30, 31])
          expect(follower.appliedDocSequence(WORKFLOW_ID)).toBeNull()
        } finally {
          view.unmount()
          doc.destroy()
        }
      })

      it('still reports a sequence below the document when tab B deleted it', () => {
        const { graph, subgraph, doc } = inputFedInterior()
        const [link] = [...subgraph.links.values()]
        applyAsTabB(doc, [
          {
            op: 'delete_node',
            path: [String(HOST_ID)],
            node_id: '21',
            removed_links: [Number(link.id)],
          },
        ])
        const { follower, view } = reopen(graph, doc)

        try {
          expect(liveNodeIds(subgraph)).toEqual([21])
          expect(follower.appliedDocSequence(WORKFLOW_ID)).toBe(4)
        } finally {
          view.unmount()
          doc.destroy()
        }
      })
    })

    it('reports the sequence when the caught-up canvas holds only what the document holds', () => {
      const graph = new LGraph()
      restoredNode(graph, 'Sink', 99)
      const host = mint(
        {
          nodes: [
            { id: 99, type: 'Sink' },
            { id: 100, type: 'Sink' },
          ],
          links: [],
        },
        { types: {} },
      )
      const { follower, view } = reopen(graph, host)

      try {
        expect(liveNodeIds(graph)).toEqual([99, 100])
        expect(follower.appliedDocSequence(WORKFLOW_ID)).toBe(5)
      } finally {
        view.unmount()
        host.destroy()
      }
    })
  })
})
