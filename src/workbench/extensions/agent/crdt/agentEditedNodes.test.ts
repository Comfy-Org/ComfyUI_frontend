import { applyOps, linksMap, mint } from '@comfyorg/comfy-multi-player'
import type { Op, WidgetCatalog } from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { reportError } from '@comfyorg/telemetry/reportError'
import { render } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, nextTick, ref, shallowRef } from 'vue'
import * as Y from 'yjs'

import { assert } from '@/base/assert'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
  enableSubgraphNodeCreation,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { createFakeAgentSocket } from './__fixtures__/agentSocket'
import { toWorkflowJson } from './__fixtures__/workflowJson'
import { encodeBase64 } from './docFrameClient'
import type { GraphOperation } from './graphOperations'
import { useAgentCrdtFollower } from './useAgentCrdtFollower'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))

const WORKFLOW_ID = 'wf-highlight'
const AGENT = 'agent:thread:turn-1'
const CATALOG: WidgetCatalog = {
  types: {
    EditSource: { widget_order: ['steps'] },
    EditSink: { widget_order: [] },
  },
}

class EditSource extends LGraphNode {
  constructor() {
    super('Edit Source')
    this.addWidget('number', 'steps', 20, () => {})
    this.addOutput('image', 'IMAGE')
    this.serialize_widgets = true
  }
}

class EditSink extends LGraphNode {
  constructor() {
    super('Edit Sink')
    this.addInput('image', 'IMAGE')
  }
}

function addNode(graph: LGraph, type: string, id: number): LGraphNode {
  const node = LiteGraph.createNode(type)
  assert(node, 'test node type is registered', { type })
  node.id = toNodeId(id)
  graph.add(node)
  return node
}

function savedWorkflow() {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({ rootGraph: graph, inputs: [] })
  graph.subgraphs.set(subgraph.id, subgraph)
  const interiorSource = addNode(subgraph, 'EditSource', 7)
  const interiorSink = addNode(subgraph, 'EditSink', 8)
  interiorSource.connect(0, interiorSink, 0)
  addNode(subgraph, 'EditSource', 6)
  addNode(graph, 'EditSource', 5)
  const source = addNode(graph, 'EditSource', 1)
  const sink = addNode(graph, 'EditSink', 2)
  source.connect(0, sink, 0)
  addNode(graph, 'EditSink', 3)
  graph.add(createTestSubgraphNode(subgraph, { id: 4 }))
  return { json: graph.serialize(), definitionId: subgraph.id }
}

type FrameOptions = { actor?: string }

function openFollowedWorkflow({ graphReady = true } = {}) {
  const socket = createFakeAgentSocket()
  const saved = savedWorkflow()
  const live = new LGraph()
  onTestFinished(enableSubgraphNodeCreation(live))
  live.configure(structuredClone(saved.json))
  const graph = shallowRef<LGraph | null>(graphReady ? live : null)
  const targetActive = ref(true)
  const onAgentEdit =
    vi.fn<
      (event: {
        workflowId: string
        nodes: readonly NodeLocatorId[]
        removedNodes: readonly NodeLocatorId[]
      }) => void
    >()
  const onBeforeAgentEdit = vi.fn((_actor: string | undefined) => true)
  let host = mint(toWorkflowJson(saved.json), CATALOG)
  let seq = 1
  let lineage = 1
  let opCount = 0

  let follower: ReturnType<typeof useAgentCrdtFollower> | undefined
  const view = render(
    defineComponent({
      setup() {
        follower = useAgentCrdtFollower(ref(WORKFLOW_ID), {
          transport: socket.transport,
          getGraph: () => graph.value,
          isTargetActive: targetActive,
          events: {
            collectsAgentEdits: () => true,
            onBeforeAgentEdit,
            onAgentEdit,
          },
        })
        return () => null
      },
    }),
    { global: { plugins: [getActivePinia()!] } },
  )
  onTestFinished(() => {
    view.unmount()
    host.destroy()
  })

  function subscribed(at: number) {
    socket.receive('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: at,
      lineage_seq: lineage,
    })
  }

  function sendState(since?: Uint8Array, actor?: string) {
    socket.receive('doc_update', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      seq,
      lineage_seq: lineage,
      ...(actor && { actor }),
      update_b64: encodeBase64(Y.encodeStateAsUpdate(host, since)),
    })
  }

  function write(
    operations: readonly GraphOperation[],
    { actor = AGENT }: FrameOptions = {},
  ) {
    const before = Y.encodeStateVector(host)
    seq++
    const ops = operations.map((operation): Op => ({
      op_id: `op-${++opCount}`,
      actor,
      base_version: seq,
      stamp: [seq, actor],
      ...operation,
    }))
    const { outcomes } = applyOps(host, ops, CATALOG)
    expect(outcomes.map(({ outcome }) => outcome)).toEqual(
      ops.map(() => 'applied'),
    )
    return before
  }

  subscribed(seq)
  sendState(undefined, AGENT)

  return {
    socket,
    live,
    graph,
    targetActive,
    onBeforeAgentEdit,
    onAgentEdit,
    definitionId: saved.definitionId,
    editedNodes: () => onAgentEdit.mock.calls.map(([event]) => event.nodes),
    removedNodes: () =>
      onAgentEdit.mock.calls.map(([event]) => event.removedNodes),
    linkInto(nodeId: number) {
      const key = [...linksMap(host).entries()].find(
        ([, tuple]) => Array.isArray(tuple) && String(tuple[3]) === `${nodeId}`,
      )?.[0]
      assert(key, 'the document links into the node', { nodeId })
      return Number(key)
    },
    edit(operations: readonly GraphOperation[], options?: FrameOptions) {
      const before = write(operations, options)
      sendState(before, options?.actor ?? AGENT)
    },
    reconnectAfter(operations: readonly GraphOperation[]) {
      const before = write(operations)
      socket.drop()
      socket.open()
      subscribed(seq)
      sendState(before, AGENT)
    },
    resetTo(operations: readonly GraphOperation[]) {
      write(operations)
      const replacement = new Y.Doc()
      Y.applyUpdate(replacement, Y.encodeStateAsUpdate(host))
      host.destroy()
      host = replacement
      lineage++
      socket.receive('doc_reset', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        lineage_seq: lineage,
      })
      seq = 1
      subscribed(0)
      sendState(undefined, AGENT)
    },
    async ownActor() {
      follower?.enqueueHumanOperations([
        { op: 'set_node_field', node_id: 3, field: 'title', value: 'Mine' },
      ])
      await nextTick()
      const frame = socket.send.mock.calls
        .map(([raw]) => raw)
        .find((raw) => raw.includes('human:'))
      const actor = frame?.match(/human:[^"]+/)?.[0]
      assert(actor, 'the local edit was sent with its actor')
      return actor
    },
  }
}

const STEPS: GraphOperation = {
  op: 'set_widget',
  node_id: 1,
  widget: 'steps',
  value: 30,
}

const ADD: GraphOperation = {
  op: 'add_node',
  node_id: 9,
  class_type: 'EditSource',
  pos: [600, 0],
  node: {
    id: 9,
    type: 'EditSource',
    pos: [600, 0],
    inputs: [],
    outputs: [{ name: 'image', type: 'IMAGE', links: [] }],
    widgets_values: [20],
  },
}

const CONNECT: GraphOperation = {
  op: 'connect',
  link_id: 90,
  from_node: 1,
  from_slot: 0,
  to_node: 3,
  to_slot: 0,
  link_type: 'IMAGE',
}

describe('nodes a live Agent edit touched', () => {
  beforeEach(() => {
    vi.stubGlobal('WebSocket', { OPEN: 1 })
    useAgentPanelStore().enabled = true
    LiteGraph.registerNodeType('EditSource', EditSource)
    LiteGraph.registerNodeType('EditSink', EditSink)
  })

  it.for<{ edit: string; operation: GraphOperation; node: string }>([
    { edit: 'an added node', operation: ADD, node: '9' },
    { edit: 'a changed value', operation: STEPS, node: '1' },
    {
      edit: 'a rename',
      operation: {
        op: 'set_node_field',
        node_id: 1,
        field: 'title',
        value: 'Base',
      },
      node: '1',
    },
    {
      edit: 'a bypass',
      operation: { op: 'set_node_field', node_id: 2, field: 'mode', value: 4 },
      node: '2',
    },
    {
      edit: 'a new link, on the node it goes into',
      operation: CONNECT,
      node: '3',
    },
  ])('names $edit', ({ operation, node }) => {
    const workflow = openFollowedWorkflow()

    workflow.edit([operation])

    expect(workflow.editedNodes()).toEqual([[node]])
  })

  it('looks at no edit nobody asks about', () => {
    const workflow = openFollowedWorkflow()
    workflow.onBeforeAgentEdit.mockReturnValue(false)
    const links = vi.spyOn(workflow.live.links, 'get')
    workflow.edit([STEPS])

    expect(workflow.live.getNodeById(toNodeId(1))?.widgets?.[0].value).toBe(30)
    expect(workflow.onAgentEdit).not.toHaveBeenCalled()
    expect(links).not.toHaveBeenCalled()
  })

  it('asks before the edit is applied', () => {
    const workflow = openFollowedWorkflow()
    const nodesBefore = vi.fn()
    workflow.onBeforeAgentEdit.mockImplementation(() => {
      nodesBefore(workflow.live.getNodeById(toNodeId(9)) ?? null)
      return true
    })

    workflow.edit([ADD])

    expect(nodesBefore).toHaveBeenCalledExactlyOnceWith(null)
    expect(workflow.live.getNodeById(toNodeId(9))).toBeTruthy()
  })

  it.for(['onBeforeAgentEdit', 'onAgentEdit'] as const)(
    'applies the edit and the next one when %s throws',
    (step) => {
      const workflow = openFollowedWorkflow()
      workflow[step].mockImplementationOnce(() => {
        throw new Error('highlight failed')
      })

      workflow.edit([ADD])
      workflow.edit([STEPS])

      expect(workflow.live.getNodeById(toNodeId(9))).toBeTruthy()
      expect(workflow.live.getNodeById(toNodeId(1))?.widgets?.[0].value).toBe(
        30,
      )
      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'highlight failed' }),
        expect.objectContaining({ errorType: 'failure_reporting_agent_edit' }),
      )
      expect(workflow.editedNodes().at(-1)).toEqual(['1'])
    },
  )

  it('names the node a removed link went into', () => {
    const workflow = openFollowedWorkflow()

    workflow.edit([
      {
        op: 'disconnect',
        link_id: workflow.linkInto(2),
        to_node: 2,
        to_slot: 0,
      },
    ])

    expect(workflow.live.getNodeById(toNodeId(2))?.inputs[0].link).toBeNull()
    expect(workflow.editedNodes()).toEqual([['2']])
  })

  it('reports a delete as an edit that names no node, not even the neighbor it was linked to', () => {
    const workflow = openFollowedWorkflow()

    workflow.edit([
      {
        op: 'delete_node',
        node_id: 1,
        removed_links: [workflow.linkInto(2)],
      },
    ])

    expect(workflow.live.getNodeById(toNodeId(1))).toBeFalsy()
    expect(workflow.editedNodes()).toEqual([[]])
    expect(workflow.removedNodes()).toEqual([['1']])
  })

  it('names a node deleted inside a subgraph by its definition', () => {
    const workflow = openFollowedWorkflow()

    workflow.edit([
      { op: 'delete_node', node_id: 7, path: ['4'], removed_links: [] },
    ])

    expect(workflow.removedNodes()).toEqual([
      [createNodeLocatorId(workflow.definitionId, 7)],
    ])
    expect(workflow.editedNodes()).toEqual([[]])
  })

  it('names only the node a rewire goes into on the main canvas', () => {
    const workflow = openFollowedWorkflow()

    workflow.edit([{ ...CONNECT, from_node: 5, to_node: 2 }])

    expect(workflow.live.getNodeById(toNodeId(2))?.getInputNode(0)?.id).toBe(
      toNodeId(5),
    )
    expect(workflow.editedNodes()).toEqual([['2']])
  })

  it('names only the node a rewire goes into inside a subgraph', () => {
    const workflow = openFollowedWorkflow()

    workflow.edit([{ ...CONNECT, from_node: 6, to_node: 8, path: ['4'] }])

    expect(
      workflow.live.subgraphs
        .get(workflow.definitionId)
        ?.getNodeById(toNodeId(8))
        ?.getInputNode(0)?.id,
    ).toBe(toNodeId(6))
    expect(workflow.editedNodes()).toEqual([
      [createNodeLocatorId(workflow.definitionId, 8)],
    ])
  })

  it('names the node a removed link went into inside a subgraph', () => {
    const workflow = openFollowedWorkflow()
    const sink = workflow.live.subgraphs
      .get(workflow.definitionId)
      ?.getNodeById(toNodeId(8))
    const link = sink?.inputs[0].link
    assert(link, 'the sink inside the subgraph is linked')

    workflow.edit([
      {
        op: 'delete_node',
        node_id: 6,
        path: ['4'],
        removed_links: [Number(link)],
      },
    ])

    expect(workflow.editedNodes()).toEqual([
      [createNodeLocatorId(workflow.definitionId, 8)],
    ])
    expect(workflow.removedNodes()).toEqual([
      [createNodeLocatorId(workflow.definitionId, 6)],
    ])
  })

  it('still names a subgraph node that is edited in the update that deletes its neighbor', () => {
    const workflow = openFollowedWorkflow()

    workflow.edit([
      { op: 'delete_node', node_id: 7, path: ['4'], removed_links: [] },
      {
        op: 'set_widget',
        node_id: 6,
        widget: 'steps',
        value: 44,
        path: ['4', '6'],
        inner_widget: 'steps',
      },
      { ...CONNECT, from_node: 6, to_node: 8, path: ['4'] },
    ])

    expect(workflow.editedNodes()[0]).toHaveLength(2)
    expect(workflow.editedNodes()[0]).toEqual(
      expect.arrayContaining([
        createNodeLocatorId(workflow.definitionId, 6),
        createNodeLocatorId(workflow.definitionId, 8),
      ]),
    )
  })

  it('names a deleted subgraph node once, without the nodes inside it', () => {
    const workflow = openFollowedWorkflow()

    workflow.edit([{ op: 'delete_node', node_id: 4, removed_links: [] }])

    expect(workflow.removedNodes()).toEqual([['4']])
  })

  it('does not name a node the user had already deleted', () => {
    const workflow = openFollowedWorkflow()
    workflow.live.remove(workflow.live.getNodeById(toNodeId(3))!)

    workflow.edit([{ op: 'delete_node', node_id: 3, removed_links: [] }])

    expect(workflow.removedNodes()).toEqual([[]])
  })

  it('names each node once, an added node last, when one frame carries several edits', () => {
    const workflow = openFollowedWorkflow()

    workflow.edit([ADD, STEPS, { ...CONNECT, from_node: 9 }])

    expect(workflow.editedNodes()).toEqual([['3', '1', '9']])
  })

  it('names a node inside a subgraph by its definition', () => {
    const workflow = openFollowedWorkflow()

    workflow.edit([
      {
        op: 'set_widget',
        node_id: 7,
        widget: 'steps',
        value: 44,
        path: ['4', '7'],
        inner_widget: 'steps',
      },
    ])

    expect(workflow.editedNodes()).toEqual([
      [createNodeLocatorId(workflow.definitionId, 7)],
    ])
  })

  it('names nothing for the stored document a tab opens with', () => {
    const workflow = openFollowedWorkflow()

    expect(workflow.live.nodes).toHaveLength(5)
    expect(workflow.editedNodes()).toEqual([])
  })

  it('names nothing for edits caught up after a reconnect', () => {
    const workflow = openFollowedWorkflow()

    workflow.reconnectAfter([STEPS])

    expect(workflow.live.getNodeById(toNodeId(1))?.widgets?.[0].value).toBe(30)
    expect(workflow.editedNodes()).toEqual([])
  })

  it('names nothing for the document that replaces the graph after a reset', () => {
    const workflow = openFollowedWorkflow()

    workflow.resetTo([STEPS])

    expect(workflow.live.getNodeById(toNodeId(1))?.widgets?.[0].value).toBe(30)
    expect(workflow.editedNodes()).toEqual([])
  })

  it('names nothing for frames that arrived before the graph loaded', async () => {
    const workflow = openFollowedWorkflow({ graphReady: false })
    workflow.edit([STEPS])

    workflow.graph.value = workflow.live
    await nextTick()

    expect(workflow.live.getNodeById(toNodeId(1))?.widgets?.[0].value).toBe(30)
    expect(workflow.editedNodes()).toEqual([])
  })

  it('does not count the stored document as edited when a live edit lands as the graph loads', async () => {
    const workflow = openFollowedWorkflow({ graphReady: false })

    workflow.graph.value = workflow.live
    workflow.edit([STEPS])
    await nextTick()

    expect(workflow.live.getNodeById(toNodeId(1))?.widgets?.[0].value).toBe(30)
    expect(workflow.editedNodes()).toEqual([])
  })

  it('names nothing for edits made while the workflow tab is inactive', async () => {
    const workflow = openFollowedWorkflow()
    workflow.targetActive.value = false
    await nextTick()

    workflow.edit([STEPS])

    expect(workflow.editedNodes()).toEqual([])
  })

  it('names nothing for the echo of an edit or undo made in this tab', async () => {
    const workflow = openFollowedWorkflow()

    workflow.edit([STEPS], { actor: await workflow.ownActor() })

    expect(workflow.editedNodes()).toEqual([])
  })

  it('names nothing for the same person editing in another tab', () => {
    const workflow = openFollowedWorkflow()

    workflow.edit([STEPS], { actor: 'human:anonymous:other-tab' })

    expect(workflow.live.getNodeById(toNodeId(1))?.widgets?.[0].value).toBe(30)
    expect(workflow.editedNodes()).toEqual([])
  })
})
