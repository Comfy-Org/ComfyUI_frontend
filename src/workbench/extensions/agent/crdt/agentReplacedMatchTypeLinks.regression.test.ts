import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import type { Op, WidgetCatalog } from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import * as Y from 'yjs'

import {
  LGraph,
  LGraphNode,
  LLink,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import { useLitegraphService } from '@/services/litegraphService'

import { DocChangeCollector } from './docChangeCollector'
import { LiveGraphApplier } from './liveGraphApplier'

const SWITCH_NODE = 9
const FLOAT_SINK_NODE = 11
const CONTEXT = { actor: 'agent:test', opIds: ['op-1'] }
const CATALOG: WidgetCatalog = {
  types: {
    TestSwitch: { widget_order: [] },
    TestInt: { widget_order: [] },
    TestFloat: { widget_order: [] },
    TestString: { widget_order: [] },
    TestFloatSink: { widget_order: [] },
  },
}

class TestSwitch extends LGraphNode {
  static override nodeData = {
    name: 'TestSwitch',
    output_matchtypes: ['value'],
  }

  constructor() {
    super('Test Switch')
    this.addOutput('output', '*')
    for (const name of ['on_false', 'on_true'])
      useLitegraphService().addNodeInput(
        this,
        transformInputSpecV1ToV2(
          [
            'COMFY_MATCHTYPE_V3',
            { template: { allowed_types: '*', template_id: 'value' } },
          ],
          { name, isOptional: false },
        ),
      )
  }
}

class TestInt extends LGraphNode {
  constructor() {
    super('Test Int')
    this.addOutput('value', 'INT')
  }
}

class TestFloat extends LGraphNode {
  constructor() {
    super('Test Float')
    this.addOutput('value', 'FLOAT')
  }
}

class TestString extends LGraphNode {
  constructor() {
    super('Test String')
    this.addOutput('value', 'STRING')
  }
}

class TestFloatSink extends LGraphNode {
  constructor() {
    super('Test Float Sink')
    this.addInput('value', 'FLOAT')
  }
}

function sourceNode(id: number, type: string, output: string, links: number[]) {
  return {
    id,
    type,
    pos: [0, id * 100],
    size: [200, 60],
    outputs: [{ name: 'value', type: output, links }],
  }
}

function envelope(linkId: number, toNode = SWITCH_NODE) {
  return {
    op_id: String(linkId).padEnd(32, '0'),
    actor: 'agent:test',
    base_version: 1,
    stamp: [linkId, 'agent:test'] as [number, string],
    to_node: toNode,
    link_id: linkId,
  }
}

function connectFloat(
  fromNode: number,
  slot: number,
  linkId: number,
  toNode = SWITCH_NODE,
): Op {
  return {
    ...envelope(linkId, toNode),
    op: 'connect',
    from_node: fromNode,
    from_slot: 0,
    to_slot: slot,
    link_type: 'FLOAT',
  }
}

function connectString(fromNode: number, slot: number, linkId: number): Op {
  return {
    ...envelope(linkId),
    op: 'connect',
    from_node: fromNode,
    from_slot: 0,
    to_slot: slot,
    link_type: 'STRING',
  }
}

function disconnect(slot: number, linkId: number): Op {
  return { ...envelope(linkId), op: 'disconnect', to_slot: slot }
}

function intSwitchWorkflow(linked: boolean) {
  return {
    nodes: [
      sourceNode(1, 'TestInt', 'INT', linked ? [21] : []),
      sourceNode(2, 'TestInt', 'INT', linked ? [22] : []),
      sourceNode(3, 'TestFloat', 'FLOAT', []),
      sourceNode(4, 'TestFloat', 'FLOAT', []),
      sourceNode(5, 'TestString', 'STRING', []),
      {
        id: FLOAT_SINK_NODE,
        type: 'TestFloatSink',
        pos: [400, 300],
        size: [200, 60],
        inputs: [{ name: 'value', type: 'FLOAT', link: null }],
      },
      {
        id: SWITCH_NODE,
        type: 'TestSwitch',
        pos: [400, 0],
        size: [200, 100],
        inputs: [
          { name: 'on_false', type: 'INT', link: linked ? 21 : null },
          { name: 'on_true', type: 'INT', link: linked ? 22 : null },
        ],
        outputs: [{ name: 'output', type: 'INT', links: [] }],
      },
    ],
    links: linked
      ? [
          [21, 1, 0, SWITCH_NODE, 0, 'INT'],
          [22, 2, 0, SWITCH_NODE, 1, 'INT'],
        ]
      : [],
  }
}

/**
 * One applier following several workflows, as the follower does across tabs.
 * Each {@link followIntSwitch} call made with it gets its own root graph, and
 * the applier sees whichever graph last received a frame.
 */
function sharedApplier() {
  let current: LGraph | null = null
  const applier = new LiveGraphApplier({ getGraph: () => current })
  return {
    applier,
    select: (graph: LGraph) => {
      current = graph
    },
  }
}

function followIntSwitch(shared?: ReturnType<typeof sharedApplier>) {
  const host = mint(intSwitchWorkflow(true), CATALOG)
  const doc = new Y.Doc()
  const collector = new DocChangeCollector(doc)
  onTestFinished(() => {
    collector.destroy()
    doc.destroy()
    host.destroy()
  })
  const graph = new LGraph()
  const applier =
    shared?.applier ?? new LiveGraphApplier({ getGraph: () => graph })
  const receiveFrame = () => {
    shared?.select(graph)
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(host, Y.encodeStateVector(doc)))
    return applier.applyChanges(doc, collector.take(), CONTEXT)
  }
  receiveFrame()
  const linkedSources = () => {
    const node = graph.getNodeById(toNodeId(SWITCH_NODE))
    return node?.inputs.map((_, slot) => {
      const link = node.getInputLink(slot)
      return link ? Number(link.origin_id) : null
    })
  }
  const applyInOneFrame = (ops: Op[]) => {
    applyOps(host, ops, CATALOG)
    return receiveFrame()
  }
  /** A lineage reset onto a fresh document minted from `workflow`. */
  const resetTo = (workflow: ReturnType<typeof intSwitchWorkflow>) => {
    const next = mint(workflow, CATALOG)
    const nextDoc = new Y.Doc()
    const nextCollector = new DocChangeCollector(nextDoc)
    onTestFinished(() => {
      nextCollector.destroy()
      nextDoc.destroy()
      next.destroy()
    })
    Y.applyUpdate(nextDoc, Y.encodeStateAsUpdate(next))
    shared?.select(graph)
    return applier.applyChanges(
      nextDoc,
      nextCollector.take(),
      CONTEXT,
      'replace',
    )
  }
  return { applyInOneFrame, graph, linkedSources, resetTo }
}

beforeEach(() => {
  LiteGraph.registerNodeType('TestSwitch', TestSwitch)
  LiteGraph.registerNodeType('TestInt', TestInt)
  LiteGraph.registerNodeType('TestFloat', TestFloat)
  LiteGraph.registerNodeType('TestString', TestString)
  LiteGraph.registerNodeType('TestFloatSink', TestFloatSink)
})

describe('an agent frame that changes the type of a resolved MatchType group', () => {
  it.for([
    {
      edit: 'replaces every input',
      ops: [connectFloat(3, 0, 23), connectFloat(4, 1, 24)],
      sources: [3, 4],
    },
    {
      edit: 'replaces one input and disconnects the other',
      ops: [connectFloat(3, 0, 23), disconnect(1, 22)],
      sources: [3, null],
    },
  ])('shows the new links when it $edit', ({ ops, sources }) => {
    const { applyInOneFrame, linkedSources } = followIntSwitch()
    expect(linkedSources()).toEqual([1, 2])

    const { failureKinds } = applyInOneFrame(ops)

    expect(failureKinds).toEqual({})
    expect(linkedSources()).toEqual(sources)
  })
})

// FRONT-5426: https://linear.app/comfyorg/issue/FRONT-5426
describe('an agent frame whose replacement link the canvas refuses', () => {
  it('keeps the link the input had', () => {
    const { applyInOneFrame, linkedSources } = followIntSwitch()

    const { failureKinds } = applyInOneFrame([connectFloat(4, 1, 24)])

    expect(failureKinds).toEqual({ agent_graph_link_refused: 1 })
    expect(linkedSources()).toEqual([1, 2])
  })

  it('lands both links when a valid replacement arrives as two frames', () => {
    const { applyInOneFrame, linkedSources } = followIntSwitch()

    applyInOneFrame([connectFloat(3, 0, 23)])
    expect(linkedSources()).toEqual([1, 2])
    const { failureKinds } = applyInOneFrame([connectFloat(4, 1, 24)])

    expect(failureKinds).toEqual({})
    expect(linkedSources()).toEqual([3, 4])
  })

  it('drops the kept link once the document replaces it with one the canvas accepts', () => {
    const { applyInOneFrame, linkedSources } = followIntSwitch()

    applyInOneFrame([connectFloat(4, 1, 24)])
    applyInOneFrame([disconnect(0, 21)])

    expect(linkedSources()).toEqual([null, 4])
  })

  it('drops the kept link when the document deletes its refused replacement', () => {
    const { applyInOneFrame, linkedSources } = followIntSwitch()

    applyInOneFrame([connectFloat(4, 1, 24)])
    const { failureKinds } = applyInOneFrame([
      // Its own op id: reusing the connect's would be a duplicate no-op.
      {
        ...disconnect(1, 24),
        op_id: 'd24'.padEnd(32, '0'),
        stamp: [25, 'agent:test'],
      },
    ])

    expect(failureKinds).toEqual({})
    expect(linkedSources()).toEqual([1, null])
  })

  it('drops the kept link when a lineage reset brings a document without it', () => {
    const { applyInOneFrame, linkedSources, resetTo } = followIntSwitch()

    applyInOneFrame([connectFloat(4, 1, 24)])
    resetTo(intSwitchWorkflow(false))

    expect(linkedSources()).toEqual([null, null])
  })

  it('keeps both cables when a second edit on the same Switch is refused too', () => {
    const { applyInOneFrame, linkedSources } = followIntSwitch()

    applyInOneFrame([connectFloat(4, 1, 24)])
    // on_false wants STRING while on_true still wants FLOAT: the canvas can
    // hold at most one of them, and neither replacement has succeeded.
    const { failureKinds } = applyInOneFrame([connectString(5, 0, 25)])

    expect(failureKinds).toEqual({ agent_graph_link_refused: 1 })
    expect(linkedSources()).toEqual([1, 2])
  })

  it('keeps the cable until a replacement lands after a second refusal', () => {
    const { applyInOneFrame, linkedSources } = followIntSwitch()

    applyInOneFrame([connectFloat(4, 1, 24)])
    applyInOneFrame([connectString(5, 0, 25)])
    expect(linkedSources()).toEqual([1, 2])
    const { failureKinds } = applyInOneFrame([connectFloat(3, 0, 26)])

    expect(failureKinds).toEqual({})
    expect(linkedSources()).toEqual([3, 4])
  })

  it('leaves the kept cable alone through a frame on another node', () => {
    const { applyInOneFrame, graph, linkedSources } = followIntSwitch()

    applyInOneFrame([connectFloat(4, 1, 24)])
    const unrelated = applyInOneFrame([connectFloat(3, 0, 31, FLOAT_SINK_NODE)])

    expect(unrelated.failureKinds).toEqual({})
    expect(linkedSources()).toEqual([1, 2])
    const sink = graph.getNodeById(toNodeId(FLOAT_SINK_NODE))
    expect(Number(sink?.getInputLink(0)?.origin_id)).toBe(3)

    applyInOneFrame([disconnect(0, 21)])
    expect(linkedSources()).toEqual([null, 4])
  })

  it('keeps each graph its own kept cable when both reuse the same link ids', () => {
    const shared = sharedApplier()
    const first = followIntSwitch(shared)
    const second = followIntSwitch(shared)

    first.applyInOneFrame([connectFloat(4, 1, 24)])
    second.applyInOneFrame([connectFloat(4, 1, 24)])
    expect(first.linkedSources()).toEqual([1, 2])
    expect(second.linkedSources()).toEqual([1, 2])

    second.applyInOneFrame([disconnect(0, 21)])
    expect(second.linkedSources()).toEqual([null, 4])
    expect(first.linkedSources()).toEqual([1, 2])

    first.applyInOneFrame([disconnect(0, 21)])
    expect(first.linkedSources()).toEqual([null, 4])
  })

  it('retries every kept cable on the Switch when one refused replacement is deleted', () => {
    const { applyInOneFrame, linkedSources } = followIntSwitch()

    applyInOneFrame([connectFloat(4, 1, 24)])
    applyInOneFrame([connectString(5, 0, 25)])
    expect(linkedSources()).toEqual([1, 2])
    // Deleting the STRING frees on_true's waiting FLOAT. Link 25 never
    // reached the canvas, so only its kept record names the Switch.
    const { failureKinds } = applyInOneFrame([
      {
        ...disconnect(0, 25),
        op_id: 'd25'.padEnd(32, '0'),
        stamp: [26, 'agent:test'],
      },
    ])

    expect(failureKinds).toEqual({})
    expect(linkedSources()).toEqual([null, 4])
  })

  it('still lands the replacement when a retried cable throws on disconnect', () => {
    const { applyInOneFrame, graph, linkedSources } = followIntSwitch()

    applyInOneFrame([connectFloat(4, 1, 24)])
    const node = graph.getNodeById(toNodeId(SWITCH_NODE))!
    const original = node.onConnectionsChange
    let thrown = false
    node.onConnectionsChange = function (type, slot, connected, ...rest) {
      original?.call(this, type, slot, connected, ...rest)
      if (!thrown && slot === 1 && !connected) {
        thrown = true
        throw new Error('extension callback failed')
      }
    }
    const { failureKinds } = applyInOneFrame([disconnect(0, 21)])

    expect(thrown).toBe(true)
    expect(failureKinds).toEqual({ agent_graph_apply_failed: 1 })
    expect(linkedSources()).toEqual([null, 4])
  })

  it('keeps both landed replacements when a connection callback throws after one lands', () => {
    const { applyInOneFrame, graph, linkedSources } = followIntSwitch()

    applyInOneFrame([connectFloat(3, 0, 23)])
    const node = graph.getNodeById(toNodeId(SWITCH_NODE))!
    const original = node.onConnectionsChange
    let thrown = false
    node.onConnectionsChange = function (type, slot, connected, ...rest) {
      original?.call(this, type, slot, connected, ...rest)
      if (!thrown && slot === 0 && connected) {
        thrown = true
        throw new Error('extension callback failed')
      }
    }
    const { failureKinds } = applyInOneFrame([connectFloat(4, 1, 24)])

    expect(thrown).toBe(true)
    expect(failureKinds).toEqual({ agent_graph_apply_failed: 1 })
    expect(linkedSources()).toEqual([3, 4])
  })
})

/** The positions of the reroutes `linkId` runs through, origin side first. */
function routeOf(graph: LGraph, linkId: number) {
  const link = graph.links.get(linkId as LLink['id'])
  if (!link) return undefined
  return LLink.getReroutes(graph, link).map(({ pos: [x, y] }) => [x, y])
}

/** Routes `linkId` through one reroute at each of `points`, origin side first. */
function routeThrough(
  graph: LGraph,
  linkId: number,
  points: [number, number][],
) {
  const link = graph.links.get(linkId as LLink['id'])!
  // Each new reroute goes before the last segment made, so place them input
  // side first.
  let before: Parameters<LGraph['createReroute']>[1] = link
  for (const point of [...points].reverse())
    before = graph.createReroute(point, before)!
  expect(routeOf(graph, linkId)).toEqual(points)
}

// Review finding on #26077 at 969d095a0c: a kept cable came back straight.
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26077#discussion_r5058747717
describe('a kept cable that ran through reroutes', () => {
  const ROUTE: [number, number][] = [
    [300, 120],
    [340, 160],
  ]

  it('comes back through the same reroutes when its replacement is refused', () => {
    const { applyInOneFrame, graph, linkedSources } = followIntSwitch()
    routeThrough(graph, 22, ROUTE)

    applyInOneFrame([connectFloat(4, 1, 24)])

    expect(linkedSources()).toEqual([1, 2])
    expect(routeOf(graph, 22)).toEqual(ROUTE)
    expect(graph.reroutes.size).toBe(2)
  })

  it('keeps its reroutes through a retry that is refused again', () => {
    const { applyInOneFrame, graph, linkedSources } = followIntSwitch()
    routeThrough(graph, 22, ROUTE)

    applyInOneFrame([connectFloat(4, 1, 24)])
    applyInOneFrame([connectString(5, 0, 25)])

    expect(linkedSources()).toEqual([1, 2])
    expect(routeOf(graph, 22)).toEqual(ROUTE)
    expect(graph.reroutes.size).toBe(2)
  })

  it('is replaced by one cable, with no reroute left behind, once its replacement lands', () => {
    const { applyInOneFrame, graph, linkedSources } = followIntSwitch()
    routeThrough(graph, 22, ROUTE)

    applyInOneFrame([connectFloat(4, 1, 24)])
    applyInOneFrame([connectString(5, 0, 25)])
    const { failureKinds } = applyInOneFrame([connectFloat(3, 0, 26)])

    expect(failureKinds).toEqual({})
    expect(linkedSources()).toEqual([3, 4])
    expect([...graph.links.keys()]).toEqual(expect.arrayContaining([24, 26]))
    expect(graph.links.size).toBe(2)
    expect(graph.reroutes.size).toBe(0)
  })

  it('keeps a reroute another cable still runs through', () => {
    const { applyInOneFrame, graph, linkedSources } = followIntSwitch()
    routeThrough(graph, 22, ROUTE)
    const [shared] = LLink.getReroutes(
      graph,
      graph.links.get(22 as LLink['id'])!,
    )
    // A second cable from the same source through the first reroute.
    const sink = graph.getNodeById(toNodeId(FLOAT_SINK_NODE))!
    sink.addInput('int', 'INT')
    const source = graph.getNodeById(toNodeId(2))!
    const branch = source.connect(0, sink, 1, shared.id)!
    expect(routeOf(graph, branch.id)).toEqual([ROUTE[0]])

    applyInOneFrame([connectFloat(4, 1, 24)])

    expect(linkedSources()).toEqual([1, 2])
    expect(routeOf(graph, 22)).toEqual(ROUTE)
    expect(routeOf(graph, branch.id)).toEqual([ROUTE[0]])
    expect(graph.reroutes.size).toBe(2)
  })
})
