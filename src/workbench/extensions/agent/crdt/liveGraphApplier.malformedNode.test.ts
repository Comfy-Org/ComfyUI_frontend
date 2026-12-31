import {
  applyOps,
  mint,
  nodesMap,
  OPAQUE_WIDGETS_KEY,
} from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { reportError } from '@comfyorg/telemetry/reportError'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { documentInputBindingSlots } from '@/core/graph/widgets/documentSlots'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { Subgraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import { followedDoc } from './__fixtures__/followedDoc'
import { LiveGraphApplier } from './liveGraphApplier'

class TestSink extends LGraphNode {
  constructor() {
    super('Test Sink')
    this.addInput('image', 'IMAGE')
  }
}

/** Shaped like cg-use-everywhere's node: one declared input, grown on connect. */
class AnythingEverywhere extends LGraphNode {
  constructor() {
    super('Anything Everywhere')
    this.addInput('anything', '*')
  }
}

class TestSource extends LGraphNode {
  constructor() {
    super('Test Source')
    this.addOutput('value', '*')
  }
}

const SAM3_INPUTS = [
  ['sam3_model', 'SAM3_MODEL'],
  ['images', 'IMAGE'],
  ['positive_points', 'STRING'],
  ['negative_points', 'STRING'],
  ['bbox', 'BBOX'],
  ['mask', 'MASK'],
  ['frame_index', 'INT'],
] as const

/** Seven declared inputs, as the core SAM3_VideoTrack node has. */
class Sam3VideoTrack extends LGraphNode {
  constructor() {
    super('SAM3_VideoTrack')
    for (const [name, type] of SAM3_INPUTS) this.addInput(name, type)
  }
}

const CATALOG: WidgetCatalog = {
  types: {
    TestSink: { widget_order: [] },
    TestSource: { widget_order: [] },
    'Anything Everywhere': { widget_order: [] },
    SAM3_VideoTrack: { widget_order: [] },
  },
}
const CONTEXT = { actor: 'agent:test:turn-1', opIds: ['op-1'] }
const HUMAN_ACTOR = 'human:user-1:tab-1'
const NODE_ID = 149
const DIAGNOSTIC_BUDGET = 1024

function sinkNode(slot: Record<string, unknown>) {
  return {
    id: NODE_ID,
    type: 'TestSink',
    pos: [400, 0],
    size: [200, 100],
    inputs: [slot],
  }
}

function setup(workflow: WorkflowJSON) {
  const graph = new LGraph()
  const { doc, collector } = followedDoc(workflow, CATALOG)
  const applier = new LiveGraphApplier({ getGraph: () => graph })
  function applyCollected() {
    return applier.applyChanges(doc, collector.take(), CONTEXT)
  }
  return { graph, doc, collector, applier, applyCollected }
}

function onlyReport() {
  const calls = vi.mocked(reportError).mock.calls
  expect(calls).toHaveLength(1)
  return calls[0]
}

function onlyReportContext(): Record<string, unknown> {
  const [, options] = onlyReport()
  assert(options.context)
  return options.context
}

function diagnosticStringChars(value: unknown): number {
  if (typeof value === 'string') return value.length
  if (Array.isArray(value)) {
    return value.reduce(
      (total, entry) => total + diagnosticStringChars(entry),
      0,
    )
  }
  if (value === null || typeof value !== 'object') return 0
  return Object.values(value).reduce(
    (total, entry) => total + diagnosticStringChars(entry),
    0,
  )
}

function stampAsOperation(doc: Y.Doc, actor = HUMAN_ACTOR) {
  doc
    .getMap('__stamps')
    .set(JSON.stringify(['node', String(NODE_ID)]), [1, actor, 'op-1'])
}

beforeEach(() => {
  LiteGraph.registerNodeType('TestSink', TestSink)
  LiteGraph.registerNodeType('TestSource', TestSource)
  LiteGraph.registerNodeType('Anything Everywhere', AnythingEverywhere)
  LiteGraph.registerNodeType('SAM3_VideoTrack', Sam3VideoTrack)
})

describe('LiveGraphApplier malformed node report', () => {
  it('names the node class and unstamped producer, and still skips the node', () => {
    const slot = { name: 'image', link: null }
    const { graph, doc, applyCollected } = setup({
      nodes: [sinkNode(slot)],
      links: [],
    })

    applyCollected()

    expect(graph.getNodeById(toNodeId(NODE_ID))).toBeNull()
    const [error, options] = onlyReport()
    expect(error).toHaveProperty(
      'message',
      'Document node 149 (TestSink) is malformed: inputs.0.type Invalid input',
    )
    expect(options).toMatchObject({
      errorType: 'agent_graph_node_malformed',
      surface: 'agent',
      context: {
        nodeId: '149',
        issues: 'inputs.0.type Invalid input',
        classType: 'TestSink',
        valueShapes: 'inputs.0.type invalid_union absent',
        producer: { origin: 'unstamped' },
      },
    })
    expect(nodesMap(doc).get('149')?.toJSON().inputs).toEqual([slot])
  })

  it('names the keys a slot does carry when its name is absent', () => {
    const { doc, applyCollected } = setup({
      nodes: [
        sinkNode({
          type: 'INT',
          link: null,
          widget: { name: 'seed' },
          label: 'seed',
        }),
      ],
      links: [],
    })
    stampAsOperation(doc)

    applyCollected()

    expect(onlyReportContext()).toMatchObject({
      valueShapes: 'inputs.0.name invalid_type absent',
      absentKeyParents:
        'inputs.0 {label:string,link:null,type:string,widget:object:1}',
    })
  })

  it('counts keys outside the slot schema instead of naming them', () => {
    const { doc, applyCollected } = setup({
      nodes: [sinkNode({ type: 'INT', link: null, customerProjectAlpha: 1 })],
      links: [],
    })
    stampAsOperation(doc)

    applyCollected()

    const parents = String(onlyReportContext().absentKeyParents)
    expect(parents).toBe('inputs.0 {link:null,type:string,other:1}')
    expect(parents).not.toContain('customerProjectAlpha')
  })

  it('leaves absentKeyParents empty when no required key is absent', () => {
    const { applyCollected } = setup({
      nodes: [sinkNode({ name: 'image', type: null, link: null })],
      links: [],
    })

    applyCollected()

    expect(onlyReportContext()).toMatchObject({ absentKeyParents: '' })
  })

  it('shapes each parent once and a bounded number of parents', () => {
    const { doc, applyCollected } = setup({
      nodes: [
        {
          ...sinkNode({}),
          inputs: Array.from({ length: 10 }, () => ({ link: null })),
        },
      ],
      links: [],
    })
    stampAsOperation(doc)

    applyCollected()

    const parents = String(onlyReportContext().absentKeyParents).split('; ')
    expect(parents).toEqual([
      'inputs.0 {link:null}',
      'inputs.1 {link:null}',
      'inputs.2 {link:null}',
      'inputs.3 {link:null}',
      '+6',
    ])
  })

  it('creates a node whose slot type is a list of types', () => {
    const { graph, applyCollected } = setup({
      nodes: [sinkNode({ name: 'image', type: ['IMAGE', 'MASK'], link: null })],
      links: [],
    })

    applyCollected()

    expect(graph.getNodeById(toNodeId(NODE_ID))?.inputs[0]?.type).toEqual([
      'IMAGE',
      'MASK',
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('creates a node whose combo slot type has an empty option list', () => {
    const { graph, applyCollected } = setup({
      nodes: [sinkNode({ name: 'sampler', type: [], link: null })],
      links: [],
    })

    applyCollected()

    expect(graph.getNodeById(toNodeId(NODE_ID))?.inputs[0]?.type).toEqual([])
    expect(reportError).not.toHaveBeenCalled()
  })

  it.for<unknown>(['tracked', '4', null])(
    'projects a node whose stored mode is %o with the default mode, without a report',
    (mode) => {
      const { graph, doc, applyCollected } = setup({
        nodes: [sinkNode({ name: 'image', type: 'IMAGE', link: null })],
        links: [],
      })
      nodesMap(doc).get(String(NODE_ID))?.set('mode', mode)

      applyCollected()

      expect(graph.getNodeById(toNodeId(NODE_ID))?.mode).toBe(
        LGraphEventMode.ALWAYS,
      )
      expect(reportError).not.toHaveBeenCalled()
    },
  )

  it('keeps the live mode when the document mode stops being a number', () => {
    const { graph, doc, collector, applier, applyCollected } = setup({
      nodes: [
        {
          ...sinkNode({ name: 'image', type: 'IMAGE', link: null }),
          mode: LGraphEventMode.BYPASS,
        },
      ],
      links: [],
    })
    applyCollected()

    doc.transact(() => {
      const node = nodesMap(doc).get(String(NODE_ID))
      node?.set('mode', 'bypass')
      node?.set('title', 'renamed')
    })
    applier.applyChanges(doc, collector.take(), CONTEXT)

    const live = graph.getNodeById(toNodeId(NODE_ID))
    expect(live?.mode).toBe(LGraphEventMode.BYPASS)
    expect(live?.title).toBe('renamed')
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports an opaque widget record with a length key instead of configuring from it', () => {
    const { graph, doc, applyCollected } = setup({
      nodes: [sinkNode({ name: 'image', type: 'IMAGE', link: null })],
      links: [],
    })
    const node = nodesMap(doc).get(String(NODE_ID))
    assert(node instanceof Y.Map)
    node.set(OPAQUE_WIDGETS_KEY, { length: 3, video: 'clip.mp4' })

    applyCollected()

    expect(graph.getNodeById(toNodeId(NODE_ID))).toBeNull()
    const [, options] = onlyReport()
    expect(options).toMatchObject({
      context: { valueShapes: `${OPAQUE_WIDGETS_KEY} custom object:2` },
    })
  })

  it.for<[Record<string, unknown>, string]>([
    [{ name: 'image' }, 'invalid_union absent'],
    [{ name: 'image', type: undefined }, 'invalid_union undefined'],
    [{ name: 'image', type: null }, 'invalid_union null'],
    [{ name: 'image', type: true }, 'invalid_union boolean'],
    [{ name: 'image', type: {} }, 'invalid_union object:0'],
    [{ name: 'image', type: { name: 'IMAGE' } }, 'invalid_union object:1'],
    [{ name: 'image', type: [0, 0] }, 'invalid_union array:2[number,number]'],
    [
      { name: 'image', type: [null, 'IMAGE'] },
      'invalid_union array:2[null,string]',
    ],
    [
      { name: 'image', type: ['IMAGE', [1]] },
      'invalid_union array:2[string,array]',
    ],
  ])(
    'separates %o, which zod collapses to one message, as %s',
    ([slot, issue]) => {
      const { applyCollected } = setup({ nodes: [sinkNode(slot)], links: [] })

      applyCollected()

      const [, options] = onlyReport()
      expect(options).toMatchObject({
        context: { valueShapes: `inputs.0.type ${issue}` },
      })
    },
  )

  it('keeps the real array length while shaping a bounded number of elements', () => {
    const { applyCollected } = setup({
      nodes: [
        sinkNode({ name: 'image', type: Array.from({ length: 40 }, () => 0) }),
      ],
      links: [],
    })

    applyCollected()

    const shapes = String(onlyReportContext().valueShapes)
    expect(shapes).toContain('array:40[')
    expect(shapes).toContain('+24]')
    expect(shapes.split('number').length - 1).toBe(16)
  })

  it('bounds an oversized diagnostic context instead of forwarding it whole', () => {
    const { doc, applyCollected } = setup({
      nodes: [
        {
          ...sinkNode({ name: 'image' }),
          inputs: Array.from({ length: 60 }, (_, index) => ({
            name: `slot${index}`,
          })),
        },
      ],
      links: [],
    })
    doc
      .getMap('__stamps')
      .set(JSON.stringify(['node', String(NODE_ID)]), [
        1,
        HUMAN_ACTOR,
        'op'.repeat(800),
      ])

    applyCollected()

    const context = onlyReportContext()
    expect(diagnosticStringChars(context)).toBeLessThanOrEqual(
      DIAGNOSTIC_BUDGET,
    )
    expect(context).toMatchObject({ nodeId: '149', classType: 'TestSink' })
    expect(context.valueShapes).toBe('')
    expect(context.producer).toMatchObject({
      origin: 'operation',
      actorKind: 'human',
      opId: expect.stringMatching(/\+\d+$/),
    })
  })

  it('does not add omission markers after short strings exhaust the budget', () => {
    const applier = new LiveGraphApplier({ getGraph: () => new LGraph() })
    const reportOnce = Reflect.get(applier, 'reportOnce')
    assert(typeof reportOnce === 'function')

    Reflect.apply(reportOnce, applier, [
      'many-short-strings',
      'many short strings',
      'agent_graph_many_short_strings',
      { values: Array.from({ length: 600 }, () => 'aa') },
    ])

    expect(diagnosticStringChars(onlyReportContext())).toBeLessThanOrEqual(
      DIAGNOSTIC_BUDGET,
    )
  })

  it('names the stamping operation, and the actor kind without its user segments', () => {
    const { graph, doc, collector, applier } = setup({ nodes: [], links: [] })
    const add = {
      op: 'add_node',
      op_id: 'malformed-add'.padEnd(32, '0'),
      actor: HUMAN_ACTOR,
      base_version: 1,
      stamp: [1, HUMAN_ACTOR],
      node_id: NODE_ID,
      class_type: 'TestSink',
      pos: [400, 0],
      node: sinkNode({ name: 'image', type: null }),
    } satisfies Op
    expect(applyOps(doc, [add], CATALOG).outcomes).toEqual([
      { op_id: add.op_id, outcome: 'applied' },
    ])

    applier.applyChanges(doc, collector.take(), CONTEXT)

    expect(graph.getNodeById(toNodeId(NODE_ID))).toBeNull()
    const [, options] = onlyReport()
    expect(options).toMatchObject({
      context: {
        classType: 'TestSink',
        valueShapes: 'inputs.0.type invalid_union null',
        producer: {
          origin: 'operation',
          actorKind: 'human',
          opId: add.op_id,
          version: 1,
        },
      },
    })
    expect(JSON.stringify(vi.mocked(reportError).mock.calls)).not.toContain(
      'user-1',
    )
  })

  it('still reports when the producer ledger is unreadable', () => {
    const { doc, applyCollected } = setup({
      nodes: [sinkNode({ name: 'image', link: null })],
      links: [],
    })
    doc.getMap('meta').set('schema_version', 'unreadable')

    applyCollected()

    const [, options] = onlyReport()
    expect(options).toMatchObject({
      context: { producer: { origin: 'unreadable' } },
    })
  })

  it.for<[string, unknown]>([
    ['a non-array stamp', 'malformed'],
    ['a stamp whose version is not a number', ['1', 'agent:a:b', 'op-1']],
  ])('reports %s as an unreadable producer', ([, stamp]) => {
    const { doc, applyCollected } = setup({
      nodes: [sinkNode({ name: 'image', link: null })],
      links: [],
    })
    doc.getMap('__stamps').set(JSON.stringify(['node', String(NODE_ID)]), stamp)

    applyCollected()

    const [, options] = onlyReport()
    expect(options).toMatchObject({
      context: { producer: { origin: 'unreadable' } },
    })
  })

  it('reports a node that stays malformed once, not once per frame that reads it', () => {
    const { doc, collector, applier, applyCollected } = setup({
      nodes: [sinkNode({ name: 'image', link: null })],
      links: [],
    })
    applyCollected()

    doc.transact(() => {
      nodesMap(doc).get('149')?.set('title', 'renamed')
    })
    applier.applyChanges(doc, collector.take(), CONTEXT)

    onlyReport()
  })

  it('reports again after the node is repaired and malformed a second time', () => {
    const { doc, collector, applier, applyCollected } = setup({
      nodes: [sinkNode({ name: 'image', link: null })],
      links: [],
    })
    applyCollected()
    onlyReport()

    /**
     * Slot changes alone are not observed — `inputs` is not a synced node
     * field — so each edit rides with a title change, which is what makes the
     * frame reach `readDocNode` at all.
     */
    function reslot(slot: Record<string, unknown>, title: string) {
      doc.transact(() => {
        const node = nodesMap(doc).get('149')
        node?.set('inputs', [slot])
        node?.set('title', title)
      })
      applier.applyChanges(doc, collector.take(), CONTEXT)
    }

    reslot({ name: 'image', type: 'IMAGE', link: null }, 'repaired')
    reslot({ name: 'image', type: {}, link: null }, 'broken again')

    const calls = vi.mocked(reportError).mock.calls
    expect(calls).toHaveLength(2)
    expect(calls[1]?.[1]).toMatchObject({
      context: { valueShapes: 'inputs.0.type invalid_union object:0' },
    })
  })
})

describe('LiveGraphApplier unnamed slots in a user workflow', () => {
  function onlyToleranceReport() {
    const [error, options] = onlyReport()
    expect(options).toMatchObject({
      errorType: 'agent_graph_node_unnamed_slot_tolerated',
      level: 'warning',
      sentryMode: 'never',
    })
    return { error, options }
  }

  it('creates an Anything Everywhere node whose grown inputs carry only a link', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          id: NODE_ID,
          type: 'Anything Everywhere',
          pos: [400, 0],
          size: [200, 100],
          inputs: [
            { name: 'anything', type: '*', link: null },
            { link: 31 },
            { link: 32 },
          ],
        },
      ],
      links: [],
    })

    applyCollected()

    const node = graph.getNodeById(toNodeId(NODE_ID))
    expect(node?.inputs.map(({ name, type }) => [name, type])).toEqual([
      ['anything', '*'],
      ['', '*'],
      ['', '*'],
    ])
    const { options } = onlyToleranceReport()
    expect(options.context).toMatchObject({
      nodeId: String(NODE_ID),
      classType: 'Anything Everywhere',
      slots: 'inputs.1; inputs.2',
    })
  })

  it('lands links on the unnamed inputs at their document index', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        { id: 1, type: 'TestSource', pos: [0, 0], size: [100, 50] },
        { id: 2, type: 'TestSource', pos: [0, 100], size: [100, 50] },
        {
          id: NODE_ID,
          type: 'Anything Everywhere',
          pos: [400, 0],
          size: [200, 100],
          inputs: [
            { name: 'anything', type: '*', link: null },
            { link: 31 },
            { link: 32 },
          ],
        },
      ],
      links: [
        [31, 1, 0, NODE_ID, 1, '*'],
        [32, 2, 0, NODE_ID, 2, '*'],
      ],
    })

    applyCollected()

    const node = graph.getNodeById(toNodeId(NODE_ID))
    const origins = node?.inputs.map((input) =>
      input.link == null ? null : graph.links.get(input.link)?.origin_id,
    )
    expect(origins).toEqual([null, toNodeId(1), toNodeId(2)])
  })

  it('lands a link on an empty-named input after an unnamed one at its document index', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        { id: 1, type: 'TestSource', pos: [0, 0], size: [100, 50] },
        {
          id: NODE_ID,
          type: 'Anything Everywhere',
          pos: [400, 0],
          size: [200, 100],
          inputs: [{ link: null }, { name: '', type: '*', link: 31 }],
        },
      ],
      links: [[31, 1, 0, NODE_ID, 1, '*']],
    })

    applyCollected()

    const node = graph.getNodeById(toNodeId(NODE_ID))
    const origins = node?.inputs.map((input) =>
      input.link == null ? null : graph.links.get(input.link)?.origin_id,
    )
    expect(origins).toEqual([null, toNodeId(1)])
  })

  // Raised in https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931#discussion_r5107618246
  describe('reload repair resolves an empty-named input after an unnamed one as connect does', () => {
    function shiftedUnnamedSetup() {
      const ctx = setup({
        nodes: [
          { id: 1, type: 'TestSource', pos: [0, 0], size: [100, 50] },
          { id: 2, type: 'TestSource', pos: [0, 100], size: [100, 50] },
          {
            id: NODE_ID,
            type: 'Anything Everywhere',
            pos: [400, 0],
            size: [200, 100],
            inputs: [{ link: null }, { name: '', type: '*', link: 31 }],
          },
        ],
        links: [[31, 1, 0, NODE_ID, 1, '*']],
      })
      ctx.applyCollected()
      return ctx
    }

    it('counts the document link as present on its bound input', () => {
      const { doc, applier } = shiftedUnnamedSetup()

      expect(applier.documentLinkIsPresent(doc, '31')).toBe(true)
      expect(applier.documentLinkInputHeldLiveOnly(doc, '31')).toBe(false)
    })

    it('keeps a live-only wire on the bound input', () => {
      const { graph, doc, applier } = shiftedUnnamedSetup()
      const node = graph.getNodeById(toNodeId(NODE_ID))
      const other = graph.getNodeById(toNodeId(2))
      assert(node && other)
      node.disconnectInput(1)
      other.connect(0, node, 1)
      expect(node.inputs[1].link).not.toBeNull()
      expect(node.inputs[1].link).not.toBe(31)

      expect(applier.documentLinkInputHeldLiveOnly(doc, '31')).toBe(true)
    })

    it('binds a reloaded node by its document link before resolving the input', () => {
      const { graph, doc, applier } = shiftedUnnamedSetup()
      const loaded = graph.getNodeById(toNodeId(NODE_ID))
      const source = graph.getNodeById(toNodeId(1))
      assert(loaded && source)
      graph.remove(loaded)
      const reloaded = LiteGraph.createNode('Anything Everywhere')
      assert(reloaded)
      reloaded.id = toNodeId(NODE_ID)
      graph.add(reloaded)
      reloaded.inputs[0].name = ''
      reloaded.addInput('', '*')
      graph.last_link_id = toLinkId(30)
      source.connect(0, reloaded, 0)
      expect(reloaded.inputs[0].link).toBe(31)

      expect(applier.documentLinkIsPresent(doc, '31')).toBe(true)
      expect(applier.documentLinkInputHeldLiveOnly(doc, '31')).toBe(false)
      expect(documentInputBindingSlots(reloaded, [undefined, ''])).toEqual([
        1, -1,
      ])
    })
  })

  // Raised in https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5059431166
  it('asks about a held link by the input it lands on, not only its empty name', () => {
    const graph = new LGraph()
    const { doc, collector } = followedDoc(
      {
        nodes: [
          { id: 1, type: 'TestSource', pos: [0, 0], size: [100, 50] },
          {
            id: NODE_ID,
            type: 'Anything Everywhere',
            pos: [400, 0],
            size: [200, 100],
            inputs: [{ link: 31 }],
          },
        ],
        links: [[31, 1, 0, NODE_ID, 0, '*']],
      },
      CATALOG,
    )
    // A pending local edit on another input that is also named ''.
    const holdsLocalLink = vi.fn(
      ({ inputName, inputSlot }: { inputName: string; inputSlot: number }) =>
        inputName === '' && inputSlot === 1,
    )
    const applier = new LiveGraphApplier({
      getGraph: () => graph,
      holdsLocalLink,
    })

    applier.applyChanges(doc, collector.take(), CONTEXT)

    expect(holdsLocalLink).toHaveBeenCalledWith(
      expect.objectContaining({ inputName: '', inputSlot: 0, linkId: 31 }),
    )
    const node = graph.getNodeById(toNodeId(NODE_ID))
    expect(node?.inputs[0].link).toBe(31)
  })

  it('still skips an unnamed user-workflow slot whose type is null', () => {
    const { graph, applyCollected } = setup({
      nodes: [sinkNode({ type: null, link: null })],
      links: [],
    })

    applyCollected()

    expect(graph.getNodeById(toNodeId(NODE_ID))).toBeNull()
    expect(onlyReport()[1]).toMatchObject({
      errorType: 'agent_graph_node_malformed',
    })
  })

  it('creates a SAM3_VideoTrack node whose extra eighth input has no name', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          id: NODE_ID,
          type: 'SAM3_VideoTrack',
          pos: [400, 0],
          size: [200, 100],
          inputs: [
            ...SAM3_INPUTS.map(([name, type]) => ({ name, type, link: null })),
            { type: 'INT', link: null },
          ],
        },
      ],
      links: [],
    })

    applyCollected()

    const node = graph.getNodeById(toNodeId(NODE_ID))
    expect(node?.inputs).toHaveLength(8)
    expect(node?.inputs[6]?.name).toBe('frame_index')
    expect(node?.inputs[7]).toMatchObject({ name: '', type: 'INT' })
    const { options } = onlyToleranceReport()
    expect(options.context).toMatchObject({ slots: 'inputs.7' })
  })

  it('tolerates an unnamed output as it does an unnamed input', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          ...sinkNode({ name: 'image', type: 'IMAGE', link: null }),
          outputs: [{ links: [] }],
        },
      ],
      links: [],
    })

    applyCollected()

    expect(graph.getNodeById(toNodeId(NODE_ID))?.outputs[0]).toMatchObject({
      name: '',
      type: '*',
    })
    expect(onlyToleranceReport().options.context).toMatchObject({
      slots: 'outputs.0',
    })
  })

  it('tolerates the node once, not once per frame that reads it', () => {
    const { doc, collector, applier, applyCollected } = setup({
      nodes: [sinkNode({ type: 'IMAGE', link: null })],
      links: [],
    })
    applyCollected()

    doc.transact(() => {
      nodesMap(doc).get(String(NODE_ID))?.set('title', 'renamed')
    })
    applier.applyChanges(doc, collector.take(), CONTEXT)

    onlyToleranceReport()
  })

  it.for<[string, string]>([
    ['an agent', 'agent:thread-1:turn-1'],
    ['a human', HUMAN_ACTOR],
  ])(
    'still skips and reports a node %s operation wrote with an unnamed slot',
    ([, actor]) => {
      const { graph, doc, applyCollected } = setup({
        nodes: [sinkNode({ type: 'IMAGE', link: null })],
        links: [],
      })
      stampAsOperation(doc, actor)

      applyCollected()

      expect(graph.getNodeById(toNodeId(NODE_ID))).toBeNull()
      expect(onlyReport()[1]).toMatchObject({
        errorType: 'agent_graph_node_malformed',
      })
    },
  )
})

describe('LiveGraphApplier unnamed slots inside a subgraph', () => {
  function addInterior(subgraph: Subgraph, id: number, type: string) {
    const node = LiteGraph.createNode(type)
    assert(node)
    node.id = toNodeId(id)
    subgraph.add(node)
    return node
  }

  // Raised in https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#pullrequestreview-6513476386
  it('confirms an interior cable on an empty-named input after an unnamed one', () => {
    const graph = new LGraph()
    const subgraph = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(subgraph.id, subgraph)
    graph.add(createTestSubgraphNode(subgraph, { id: 10 }))
    const source = addInterior(subgraph, 1, 'TestSource')
    const target = addInterior(subgraph, 2, 'Anything Everywhere')
    target.inputs[0].name = ''
    target.addInput('', '*')
    const link = source.connect(0, target, 1)
    assert(link)
    const definition = subgraph.asSerialisable()
    definition.nodes = definition.nodes.map((node) =>
      String(node.id) === String(target.id)
        ? {
            ...node,
            inputs: node.inputs?.map((input, index) =>
              index === 0 ? ({ link: null } as typeof input) : input,
            ),
          }
        : node,
    )
    const { doc, collector } = followedDoc(
      {
        nodes: [{ id: 10, type: subgraph.id }],
        links: [],
        definitions: { subgraphs: [definition] },
      },
      CATALOG,
    )
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    applier.applyChanges(doc, collector.take(), CONTEXT)

    expect(target.inputs.map((input) => input.link ?? null)).toEqual([
      null,
      link.id,
    ])
    expect(applier.absenceFrom(doc)).toBe('none')
  })

  // Raised in https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5059337207
  it('removes an interior cable the document drops from an empty-named input after an unnamed one', () => {
    const graph = new LGraph()
    const subgraph = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(subgraph.id, subgraph)
    graph.add(createTestSubgraphNode(subgraph, { id: 10 }))
    const source = addInterior(subgraph, 1, 'TestSource')
    const target = addInterior(subgraph, 2, 'Anything Everywhere')
    // Live as the applier configures a tolerated node: unnamed reads as ''.
    target.inputs[0].name = ''
    target.addInput('', '*')
    const link = source.connect(0, target, 1)
    assert(link)
    const definition = subgraph.asSerialisable()
    // The document keeps the workflow's unnamed first input.
    definition.nodes = definition.nodes.map((node) =>
      String(node.id) === String(target.id)
        ? {
            ...node,
            inputs: node.inputs?.map((input, index) =>
              index === 0 ? ({ link: null } as typeof input) : input,
            ),
          }
        : node,
    )
    const { doc, collector } = followedDoc(
      {
        nodes: [{ id: 10, type: subgraph.id }],
        links: [],
        definitions: { subgraphs: [definition] },
      },
      CATALOG,
    )
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    applier.applyChanges(doc, collector.take(), CONTEXT)
    expect(target.inputs[1].link).toBe(link.id)

    const dropped = {
      ...definition,
      links: [],
      nodes: definition.nodes.map((node) => ({
        ...node,
        inputs: node.inputs?.map((input) => ({ ...input, link: null })),
        outputs: node.outputs?.map((output) => ({ ...output, links: [] })),
      })),
    }
    const minted = mint(
      { nodes: [], links: [], definitions: { subgraphs: [dropped] } },
      CATALOG,
    )
      .getMap<unknown>('definitions')
      .get(subgraph.id)
    assert(minted instanceof Y.Map)
    doc.getMap<unknown>('definitions').set(subgraph.id, minted.clone())
    applier.applyChanges(doc, collector.take(), CONTEXT)

    expect(target.inputs.map((input) => input.link ?? null)).toEqual([
      null,
      null,
    ])
    expect(subgraph.links.has(link.id)).toBe(false)
  })
})
