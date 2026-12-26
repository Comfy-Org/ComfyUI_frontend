import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import type { Op, WidgetCatalog } from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import * as Y from 'yjs'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useLitegraphService } from '@/services/litegraphService'

import { DocChangeCollector } from './docChangeCollector'
import { LiveGraphApplier } from './liveGraphApplier'

const SWITCH_NODE = 9
const CONTEXT = { actor: 'agent:test', opIds: ['op-1'] }
const CATALOG: WidgetCatalog = {
  types: {
    TestSwitch: { widget_order: [] },
    TestInt: { widget_order: [] },
    TestFloat: { widget_order: [] },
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

function sourceNode(id: number, type: string, output: string, links: number[]) {
  return {
    id,
    type,
    pos: [0, id * 100],
    size: [200, 60],
    outputs: [{ name: 'value', type: output, links }],
  }
}

function envelope(linkId: number) {
  return {
    op_id: String(linkId).padEnd(32, '0'),
    actor: 'agent:test',
    base_version: 1,
    stamp: [linkId, 'agent:test'] as [number, string],
    to_node: SWITCH_NODE,
    link_id: linkId,
  }
}

function connectFloat(fromNode: number, slot: number, linkId: number): Op {
  return {
    ...envelope(linkId),
    op: 'connect',
    from_node: fromNode,
    from_slot: 0,
    to_slot: slot,
    link_type: 'FLOAT',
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

function followIntSwitch() {
  const host = mint(intSwitchWorkflow(true), CATALOG)
  const doc = new Y.Doc()
  const collector = new DocChangeCollector(doc)
  onTestFinished(() => {
    collector.destroy()
    doc.destroy()
    host.destroy()
  })
  const graph = new LGraph()
  const applier = new LiveGraphApplier({ getGraph: () => graph })
  const receiveFrame = () => {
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
    return applier.applyChanges(
      nextDoc,
      nextCollector.take(),
      CONTEXT,
      'replace',
    )
  }
  return { applyInOneFrame, linkedSources, resetTo }
}

beforeEach(() => {
  LiteGraph.registerNodeType('TestSwitch', TestSwitch)
  LiteGraph.registerNodeType('TestInt', TestInt)
  LiteGraph.registerNodeType('TestFloat', TestFloat)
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
})
