import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON
} from '@comfyorg/comfy-multi-player'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished
} from 'vitest'
import * as Y from 'yjs'

import {
  LGraph,
  LGraphNode,
  LiteGraph,
  SubgraphNode
} from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
  enableSubgraphNodeCreation
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { reportError } from '@comfyorg/telemetry/reportError'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import { AgentCrdtProjection } from './agentCrdtProjection'
import { FollowerDoc } from './followerDoc'
import type { GraphOperation } from './graphOperations'

const SAMPLER = 'InteriorOrderSampler'
const SUBGRAPH_ID = '5b0c7c47-2d0f-4c4e-9a1e-8f6c2b8f2a10'
const HOST_ID = 1

const INTERIOR_TYPES = [
  { type: 'CLIPLoader', widget: 'clip_name', value: 'clip.safetensors' },
  { type: 'MiniMaxH3SigmaShift', widget: 'shift', value: 1 },
  { type: 'VAELoader', widget: 'vae_name', value: 'vae.safetensors' },
  { type: SAMPLER, widget: 'steps', value: 20 }
] as const

type InteriorType = (typeof INTERIOR_TYPES)[number]['type']

interface InteriorSpec {
  id: number
  type: InteriorType
}

function noop() {}

function registerInteriorTypes() {
  for (const { type, widget, value } of INTERIOR_TYPES) {
    class Interior extends LGraphNode {
      constructor() {
        super(type)
        this.addWidget(
          typeof value === 'number' ? 'number' : 'text',
          widget,
          value,
          noop
        )
        this.serialize_widgets = true
      }
    }
    LiteGraph.registerNodeType(type, Interior)
  }
}

const CATALOG: WidgetCatalog = {
  types: Object.fromEntries(
    INTERIOR_TYPES.map(({ type, widget }) => [type, { widget_order: [widget] }])
  )
}

function interiorGraph(interiors: readonly InteriorSpec[]): LGraph {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({ rootGraph: graph, id: SUBGRAPH_ID })
  graph.subgraphs.set(subgraph.id, subgraph)
  for (const { id, type } of interiors) {
    const node = LiteGraph.createNode(type)
    assert.exists(node)
    node.id = toNodeId(id)
    subgraph.add(node)
  }
  graph.add(createTestSubgraphNode(subgraph, { id: HOST_ID }))
  return graph
}

type SerializedNode = ReturnType<LGraph['serialize']>['nodes'][number]

function withCopiedFlags(node: SerializedNode) {
  return { ...node, flags: { ...node.flags } }
}

function toWorkflow(graph: LGraph): WorkflowJSON {
  const serialized = graph.serialize()
  return { ...serialized, nodes: serialized.nodes.map(withCopiedFlags) }
}

function widgetEntry(widget: IBaseWidget) {
  return [widget.name, widget.value] as const
}

function widgetsOf(node: LGraphNode | null | undefined) {
  assert.exists(node)
  return Object.fromEntries((node.widgets ?? []).map(widgetEntry))
}

function liveInterior(subgraph: LGraph, id: number) {
  return widgetsOf(subgraph.getNodeById(toNodeId(id)))
}

function nodeType(node: LGraphNode) {
  return node.type
}

function addLiveInterior(subgraph: LGraph, { id, type }: InteriorSpec) {
  const node = LiteGraph.createNode(type)
  assert.exists(node)
  node.id = toNodeId(id)
  subgraph.add(node)
}

function removeLiveInterior(subgraph: LGraph, id: number) {
  const node = subgraph.getNodeById(toNodeId(id))
  assert.exists(node)
  subgraph.remove(node)
}

function setSteps(nodeId: number, value: number): GraphOperation {
  return {
    op: 'set_widget',
    node_id: nodeId,
    widget: 'steps',
    value,
    path: [String(HOST_ID), String(nodeId)],
    inner_widget: 'steps'
  }
}

function setClip(nodeId: number, value: string): GraphOperation {
  return {
    op: 'set_widget',
    node_id: nodeId,
    widget: 'clip_name',
    value,
    path: [String(HOST_ID), String(nodeId)],
    inner_widget: 'clip_name'
  }
}

function deleteInterior(nodeId: number): GraphOperation {
  return {
    op: 'delete_node',
    node_id: nodeId,
    path: [HOST_ID],
    removed_links: []
  }
}

function followerSession(
  documentInteriors: readonly InteriorSpec[],
  liveInteriors: readonly InteriorSpec[]
) {
  const hostDoc = mint(toWorkflow(interiorGraph(documentInteriors)), CATALOG)
  const graph = interiorGraph(liveInteriors)
  const subgraph = graph.subgraphs.get(SUBGRAPH_ID)
  assert.exists(subgraph)
  const follower = new FollowerDoc()
  follower.applyRemoteUpdate(Y.encodeStateAsUpdate(hostDoc))
  const projection = new AgentCrdtProjection(() => graph)
  projection.bind('workflow', follower)
  let seq = 1
  let opCount = 0
  function toOp(operation: GraphOperation): Op {
    opCount += 1
    return {
      op_id: `op-${opCount}`,
      actor: 'agent:test',
      base_version: opCount,
      stamp: [opCount, 'agent:test'],
      ...operation
    }
  }
  function apply(...operations: GraphOperation[]) {
    seq += 1
    const vector = Y.encodeStateVector(hostDoc)
    const ops = operations.map(toOp)
    expect(applyOps(hostDoc, ops, CATALOG).outcomes).toEqual(
      ops.map(({ op_id }) => ({ op_id, outcome: 'applied' }))
    )
    const update = Y.encodeStateAsUpdate(hostDoc, vector)
    follower.applyRemoteUpdate(update)
    expect(
      projection.applyFrame({ workflowId: 'workflow', seq, update })
    ).toMatchObject({ applied: true })
  }
  return { subgraph, apply, projection }
}

interface LiveChange {
  removed: readonly number[]
  added: readonly InteriorSpec[]
}

function changeLive(subgraph: LGraph, { removed, added }: LiveChange) {
  for (const id of removed) removeLiveInterior(subgraph, id)
  for (const spec of added) addLiveInterior(subgraph, spec)
}

function steps(subgraph: LGraph, id: number) {
  return liveInterior(subgraph, id).steps
}

beforeEach(registerInteriorTypes)

describe('PM-2809 subgraph interior identity', () => {
  it('lands an interior edit on the same-id node when live order differs from document order', () => {
    const graph = new LGraph()
    onTestFinished(enableSubgraphNodeCreation(graph))
    const hostDoc = mint(
      toWorkflow(
        interiorGraph([
          { id: 128, type: 'CLIPLoader' },
          { id: 141, type: 'MiniMaxH3SigmaShift' },
          { id: 119, type: 'VAELoader' }
        ])
      ),
      CATALOG
    )
    const follower = new FollowerDoc()
    const first = new AgentCrdtProjection(() => graph)
    first.bind('workflow', follower)
    const seed = Y.encodeStateAsUpdate(hostDoc)
    follower.applyRemoteUpdate(seed)
    expect(
      first.applyFrame({ workflowId: 'workflow', seq: 1, update: seed })
    ).toMatchObject({ applied: true })
    const host = graph.getNodeById(toNodeId(HOST_ID))
    assert.instanceOf(host, SubgraphNode)
    const subgraph = host.subgraph

    const order = [141, 119, 128]
    subgraph._nodes.sort(
      (a, b) => order.indexOf(Number(a.id)) - order.indexOf(Number(b.id))
    )
    expect(subgraph.nodes.map(nodeType)).toEqual([
      'MiniMaxH3SigmaShift',
      'VAELoader',
      'CLIPLoader'
    ])

    const fresh = new AgentCrdtProjection(() => graph)
    fresh.bind('workflow', follower)
    const vector = Y.encodeStateVector(hostDoc)
    const op: Op = {
      op_id: 'op-shift',
      actor: 'agent:test',
      base_version: 2,
      stamp: [2, 'agent:test'],
      ...({
        op: 'set_widget',
        node_id: 141,
        widget: 'shift',
        value: 7,
        path: ['1', '141'],
        inner_widget: 'shift'
      } satisfies GraphOperation)
    }
    expect(applyOps(hostDoc, [op], CATALOG).outcomes).toEqual([
      { op_id: 'op-shift', outcome: 'applied' }
    ])
    const update = Y.encodeStateAsUpdate(hostDoc, vector)
    follower.applyRemoteUpdate(update)
    expect(
      fresh.applyFrame({ workflowId: 'workflow', seq: 2, update })
    ).toMatchObject({ applied: true })

    expect(liveInterior(subgraph, 141)).toEqual({ shift: 7 })
    expect(liveInterior(subgraph, 128)).toEqual({
      clip_name: 'clip.safetensors'
    })
    expect(liveInterior(subgraph, 119)).toEqual({
      vae_name: 'vae.safetensors'
    })
    expect(reportError).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        errorType: 'agent_graph_interior_type_mismatch'
      })
    )
  })

  it('pairs by id before position when same-type interiors are reordered', () => {
    const { subgraph, apply } = followerSession(
      [
        { id: 11, type: SAMPLER },
        { id: 12, type: SAMPLER }
      ],
      [
        { id: 12, type: SAMPLER },
        { id: 11, type: SAMPLER }
      ]
    )

    apply(setSteps(11, 7))

    expect(steps(subgraph, 11)).toBe(7)
    expect(steps(subgraph, 12)).toBe(20)
  })

  it('keeps a valid reminted pair when a different cached target disappears', () => {
    const { subgraph, apply } = followerSession(
      [
        { id: 11, type: SAMPLER },
        { id: 12, type: SAMPLER }
      ],
      [
        { id: 101, type: SAMPLER },
        { id: 102, type: SAMPLER }
      ]
    )
    apply(setSteps(11, 5))
    expect(steps(subgraph, 101)).toBe(5)

    removeLiveInterior(subgraph, 101)
    apply(setSteps(12, 77))

    expect(steps(subgraph, 102)).toBe(77)
  })

  it('deletes a restored exact-id interior after an unresolved pairing was cached', () => {
    const { subgraph, apply } = followerSession(
      [
        { id: 11, type: SAMPLER },
        { id: 12, type: SAMPLER }
      ],
      []
    )
    apply(setSteps(11, 5))
    addLiveInterior(subgraph, { id: 12, type: SAMPLER })

    apply(deleteInterior(12))

    expect(subgraph.getNodeById(toNodeId(12))).toBeNull()
  })

  it('does not delete a live node that another document interior claims', () => {
    const { subgraph, apply } = followerSession(
      [
        { id: 11, type: SAMPLER },
        { id: 12, type: 'VAELoader' }
      ],
      [
        { id: 12, type: SAMPLER },
        { id: 102, type: 'VAELoader' }
      ]
    )
    apply(setSteps(11, 5))
    expect(steps(subgraph, 12)).toBe(5)

    apply(deleteInterior(12))

    expect(steps(subgraph, 12)).toBe(5)
  })

  it('edits an interior that appears after an empty mapping was cached', () => {
    const { subgraph, apply } = followerSession([{ id: 11, type: SAMPLER }], [])
    apply(setSteps(11, 5))
    addLiveInterior(subgraph, { id: 101, type: SAMPLER })

    apply(setSteps(11, 7))

    expect(steps(subgraph, 101)).toBe(7)
  })

  it('reports a refused interior write and applies it on retry', () => {
    const { subgraph, apply, projection } = followerSession(
      [{ id: 11, type: SAMPLER }],
      [{ id: 101, type: 'VAELoader' }]
    )

    apply(setSteps(11, 10))

    expect(projection.hasPendingFailure('workflow')).toBe(true)
    changeLive(subgraph, {
      removed: [101],
      added: [{ id: 102, type: SAMPLER }]
    })
    projection.retryFailed('workflow')
    expect(steps(subgraph, 102)).toBe(10)
    expect(projection.hasPendingFailure('workflow')).toBe(false)
  })

  describe('leaves an established interior unresolved after its target is gone', () => {
    it.for([
      {
        name: 'and a same-type node is added',
        document: [{ id: 11, type: SAMPLER }],
        change: { removed: [101], added: [{ id: 201, type: SAMPLER }] },
        untouched: [{ id: 201, widgets: { steps: 20 } }]
      },
      {
        name: 'while an unresolved sibling rebuilds the mapping',
        document: [
          { id: 11, type: SAMPLER },
          { id: 12, type: 'VAELoader' }
        ],
        change: { removed: [101], added: [{ id: 201, type: SAMPLER }] },
        untouched: [{ id: 201, widgets: { steps: 20 } }]
      },
      {
        name: 'and its id is reused by another type',
        document: [{ id: 11, type: SAMPLER }],
        change: {
          removed: [101],
          added: [
            { id: 101, type: 'VAELoader' },
            { id: 102, type: SAMPLER }
          ]
        },
        untouched: [
          { id: 101, widgets: { vae_name: 'vae.safetensors' } },
          { id: 102, widgets: { steps: 20 } }
        ]
      }
    ] satisfies {
      name: string
      document: InteriorSpec[]
      change: LiveChange
      untouched: { id: number; widgets: Record<string, unknown> }[]
    }[])('$name', ({ document, change, untouched }) => {
      const { subgraph, apply, projection } = followerSession(document, [
        { id: 101, type: SAMPLER }
      ])
      apply(setSteps(11, 5))
      expect(steps(subgraph, 101)).toBe(5)
      changeLive(subgraph, change)

      apply(setSteps(11, 77))

      for (const { id, widgets } of untouched)
        expect(liveInterior(subgraph, id)).toEqual(widgets)
      expect(projection.hasPendingFailure('workflow')).toBe(true)
    })
  })

  describe('does not delete an unrelated node for a lost or unresolved interior', () => {
    it.for([
      {
        name: 'that was never paired and whose id an unrelated node holds',
        document: [
          { id: 11, type: SAMPLER },
          { id: 12, type: 'VAELoader' }
        ],
        live: [
          { id: 101, type: SAMPLER },
          { id: 12, type: SAMPLER }
        ],
        change: { removed: [], added: [] },
        deleted: 12,
        survivor: 12
      },
      {
        name: 'that reuses the interior id with another type',
        document: [
          { id: 11, type: SAMPLER },
          { id: 12, type: 'VAELoader' }
        ],
        live: [
          { id: 101, type: SAMPLER },
          { id: 102, type: 'VAELoader' }
        ],
        change: { removed: [102], added: [{ id: 12, type: SAMPLER }] },
        deleted: 12,
        survivor: 12
      },
      {
        name: 'that reuses the lost target id with another type',
        document: [
          { id: 11, type: SAMPLER },
          { id: 12, type: 'VAELoader' }
        ],
        live: [
          { id: 101, type: SAMPLER },
          { id: 102, type: 'VAELoader' }
        ],
        change: { removed: [102], added: [{ id: 102, type: SAMPLER }] },
        deleted: 12,
        survivor: 102
      }
    ] satisfies {
      name: string
      document: InteriorSpec[]
      live: InteriorSpec[]
      change: LiveChange
      deleted: number
      survivor: number
    }[])('$name', ({ document, live, change, deleted, survivor }) => {
      const { subgraph, apply } = followerSession(document, live)
      apply(setSteps(11, 5))
      changeLive(subgraph, change)
      apply(setSteps(11, 6))

      apply(deleteInterior(deleted))

      expect(steps(subgraph, survivor)).toBe(20)
    })
  })

  describe('replays a failed deletion frame against the same interior identity', () => {
    it('keeps an unrelated node that holds the id of a never-paired interior', () => {
      const { subgraph, apply, projection } = followerSession(
        [
          { id: 11, type: SAMPLER },
          { id: 12, type: 'VAELoader' },
          { id: 13, type: 'CLIPLoader' }
        ],
        [
          { id: 101, type: SAMPLER },
          { id: 12, type: SAMPLER },
          { id: 103, type: 'CLIPLoader' }
        ]
      )
      apply(setSteps(11, 5))
      removeLiveInterior(subgraph, 103)

      apply(deleteInterior(12), setClip(13, 'other.safetensors'))
      expect(projection.hasPendingFailure('workflow')).toBe(true)
      projection.retryFailed('workflow')

      expect(steps(subgraph, 12)).toBe(20)
      expect(steps(subgraph, 101)).toBe(5)
    })

    it('keeps a same-type node that took the id of a completed deletion', () => {
      const { subgraph, apply, projection } = followerSession(
        [
          { id: 11, type: SAMPLER },
          { id: 13, type: 'CLIPLoader' }
        ],
        [
          { id: 101, type: SAMPLER },
          { id: 103, type: 'CLIPLoader' }
        ]
      )
      apply(setSteps(11, 5))
      changeLive(subgraph, {
        removed: [103],
        added: [
          { id: 11, type: SAMPLER },
          { id: 103, type: 'VAELoader' }
        ]
      })

      apply(deleteInterior(11), setClip(13, 'other.safetensors'))
      expect(subgraph.getNodeById(toNodeId(101))).toBeNull()
      expect(projection.hasPendingFailure('workflow')).toBe(true)
      projection.retryFailed('workflow')

      expect(steps(subgraph, 11)).toBe(20)
    })

    it('keeps a node that took the id of a lost interior while a sibling rebuilds the mapping', () => {
      const { subgraph, apply, projection } = followerSession(
        [
          { id: 11, type: SAMPLER },
          { id: 12, type: 'VAELoader' },
          { id: 13, type: 'CLIPLoader' }
        ],
        [
          { id: 101, type: SAMPLER },
          { id: 102, type: 'VAELoader' },
          { id: 103, type: 'MiniMaxH3SigmaShift' }
        ]
      )
      apply(setSteps(11, 5))
      changeLive(subgraph, {
        removed: [102],
        added: [{ id: 12, type: SAMPLER }]
      })

      apply(deleteInterior(12), setClip(13, 'other.safetensors'))
      expect(steps(subgraph, 12)).toBe(20)
      expect(projection.hasPendingFailure('workflow')).toBe(true)
      projection.retryFailed('workflow')

      expect(steps(subgraph, 12)).toBe(20)
      expect(steps(subgraph, 101)).toBe(5)
    })

    it('removes a reminted interior whose first removal threw', () => {
      const { subgraph, apply, projection } = followerSession(
        [{ id: 11, type: SAMPLER }],
        [{ id: 101, type: SAMPLER }]
      )
      apply(setSteps(11, 5))
      const remove = subgraph.remove.bind(subgraph)
      let failRemoval = true
      subgraph.remove = (node) => {
        if (failRemoval) {
          failRemoval = false
          throw new Error('removal failed')
        }
        remove(node)
      }

      apply(deleteInterior(11))
      expect(subgraph.getNodeById(toNodeId(101))).not.toBeNull()
      projection.retryFailed('workflow')

      expect(subgraph.getNodeById(toNodeId(101))).toBeNull()
      expect(projection.hasPendingFailure('workflow')).toBe(false)
    })
  })

  describe('retries a deletion whose removal threw without touching a replacement', () => {
    type FailurePoint = (subgraph: LGraph, target: LGraphNode) => void

    function failOnce(install: (fail: () => void) => void) {
      let armed = true
      install(() => {
        if (!armed) return
        armed = false
        throw new Error('removal failed')
      })
    }

    const beforeDetach: FailurePoint = (subgraph) => {
      const remove = subgraph.remove.bind(subgraph)
      failOnce((fail) => {
        subgraph.remove = (node, options) => {
          fail()
          remove(node, options)
        }
      })
    }

    const inRemovalCallback: FailurePoint = (_subgraph, target) =>
      failOnce((fail) => {
        target.onRemoved = fail
      })

    const inGraphRemovedHook: FailurePoint = (subgraph) =>
      failOnce((fail) => {
        subgraph.onNodeRemoved = fail
      })

    const inAfterChange: FailurePoint = (subgraph) => {
      const afterChange = subgraph.afterChange.bind(subgraph)
      failOnce((fail) => {
        subgraph.afterChange = (info) => {
          afterChange(info)
          fail()
        }
      })
    }

    it.for([
      { name: 'before detach', failAt: beforeDetach, paired: true },
      {
        name: 'in the removal callback',
        failAt: inRemovalCallback,
        paired: true
      },
      {
        name: 'in the graph removal hook',
        failAt: inGraphRemovedHook,
        paired: true
      },
      {
        name: 'after the change is recorded',
        failAt: inAfterChange,
        paired: true
      },
      {
        name: 'in the removal callback for an interior that kept its id',
        failAt: inRemovalCallback,
        paired: false
      }
    ] satisfies { name: string; failAt: FailurePoint; paired: boolean }[])(
      'when it throws $name',
      ({ failAt, paired }) => {
        const liveId = paired ? 101 : 11
        const { subgraph, apply, projection } = followerSession(
          [{ id: 11, type: SAMPLER }],
          [{ id: liveId, type: SAMPLER }]
        )
        if (paired) apply(setSteps(11, 5))
        const target = subgraph.getNodeById(toNodeId(liveId))
        assert.exists(target)
        failAt(subgraph, target)

        apply(deleteInterior(11))
        expect(projection.hasPendingFailure('workflow')).toBe(true)
        if (subgraph.getNodeById(toNodeId(liveId)) === target)
          removeLiveInterior(subgraph, liveId)
        addLiveInterior(subgraph, { id: liveId, type: SAMPLER })
        projection.retryFailed('workflow')

        expect(steps(subgraph, liveId)).toBe(20)
        expect(projection.hasPendingFailure('workflow')).toBe(false)
      }
    )

    it('keeps a node that refuses removal without leaving a failure', () => {
      const { subgraph, apply, projection } = followerSession(
        [{ id: 11, type: SAMPLER }],
        [{ id: 101, type: SAMPLER }]
      )
      apply(setSteps(11, 5))
      const target = subgraph.getNodeById(toNodeId(101))
      assert.exists(target)
      target.ignore_remove = true

      apply(deleteInterior(11))

      expect(subgraph.getNodeById(toNodeId(101))).toBe(target)
      expect(projection.hasPendingFailure('workflow')).toBe(false)
    })
  })

  describe('unique-type fallback', () => {
    it.for([
      {
        name: 'pairs a reminted interior whose positional peer has another type',
        document: [
          { id: 11, type: SAMPLER },
          { id: 12, type: 'VAELoader' }
        ],
        live: [
          { id: 102, type: 'VAELoader' },
          { id: 101, type: SAMPLER }
        ],
        edited: 11,
        expected: [{ id: 101, steps: 9 }]
      },
      {
        name: 'refuses two matching live candidates',
        document: [{ id: 11, type: SAMPLER }],
        live: [
          { id: 101, type: SAMPLER },
          { id: 102, type: SAMPLER }
        ],
        edited: 11,
        expected: [
          { id: 101, steps: 20 },
          { id: 102, steps: 20 }
        ]
      },
      {
        name: 'refuses two document interiors competing for one live candidate',
        document: [
          { id: 11, type: SAMPLER },
          { id: 12, type: SAMPLER }
        ],
        live: [{ id: 101, type: SAMPLER }],
        edited: 11,
        expected: [{ id: 101, steps: 20 }]
      },
      {
        name: 'leaves an id-claimed peer out of the candidates',
        document: [
          { id: 11, type: SAMPLER },
          { id: 12, type: SAMPLER }
        ],
        live: [
          { id: 11, type: SAMPLER },
          { id: 102, type: SAMPLER },
          { id: 200, type: 'VAELoader' }
        ],
        edited: 12,
        expected: [
          { id: 102, steps: 9 },
          { id: 11, steps: 20 }
        ]
      }
    ] satisfies {
      name: string
      document: InteriorSpec[]
      live: InteriorSpec[]
      edited: number
      expected: { id: number; steps: number }[]
    }[])('$name', ({ document, live, edited, expected }) => {
      const { subgraph, apply } = followerSession(document, live)

      apply(setSteps(edited, 9))

      for (const { id, steps: value } of expected)
        expect(steps(subgraph, id)).toBe(value)
    })
  })
  describe('refuses same-type interiors when one id is taken by another type', () => {
    it.for([
      { name: 'edits 11, occupant first', occupantFirst: true, edited: 11 },
      { name: 'edits 12, occupant first', occupantFirst: true, edited: 12 },
      { name: 'edits 11, sampler first', occupantFirst: false, edited: 11 },
      { name: 'edits 12, sampler first', occupantFirst: false, edited: 12 }
    ])('$name', ({ occupantFirst, edited }) => {
      const occupant = { id: 11, type: 'VAELoader' } satisfies InteriorSpec
      const sampler = { id: 101, type: SAMPLER } satisfies InteriorSpec
      const { subgraph, apply, projection } = followerSession(
        [
          { id: 11, type: SAMPLER },
          { id: 12, type: SAMPLER }
        ],
        occupantFirst ? [occupant, sampler] : [sampler, occupant]
      )

      apply(setSteps(edited, 9))

      expect(steps(subgraph, 101)).toBe(20)
      expect(liveInterior(subgraph, 11)).toEqual({
        vae_name: 'vae.safetensors'
      })
      expect(projection.hasPendingFailure('workflow')).toBe(true)
    })
  })
})
