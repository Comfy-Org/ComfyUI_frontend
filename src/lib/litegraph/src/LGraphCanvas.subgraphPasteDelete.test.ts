import type { LinkId } from '@comfyorg/graph-model/linkId'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import type { Reroute } from '@/lib/litegraph/src/litegraph'
import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LLink,
  LiteGraph,
  SubgraphNode,
  createUuidv4,
} from '@/lib/litegraph/src/litegraph'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

import {
  createTestSubgraphData,
  registerTestSubgraphNodeTypes,
} from './subgraph/__fixtures__/subgraphHelpers'

vi.mock(import('@/services/litegraphService'))

const INTERIOR_TYPE = 'test/qa4-interior'
const PLAIN_TYPE = 'test/qa4-plain'

const ORIGINAL_SEED = 4242
const COPY_SEED = 99

class PromotableSeedInteriorNode extends LGraphNode {
  constructor() {
    super('QA4 Interior')
    this.serialize_widgets = true
    const seedSlot = this.addInput('seed', 'NUMBER')
    seedSlot.widget = { name: 'seed' }
    this.addInput('image', 'IMAGE')
    this.addOutput('out', 'NUMBER')
    this.addWidget('number', 'seed', 20, () => {})
  }
}

class PlainNode extends LGraphNode {
  constructor() {
    super('QA4 Plain')
    this.addInput('in', '*')
    this.addOutput('out', '*')
  }
}

const canvases: LGraphCanvas[] = []

function createDocumentAttachedCanvas(graph: LGraph): LGraphCanvas {
  const el = document.createElement('canvas')
  el.width = 800
  el.height = 600
  el.getContext = vi.fn().mockReturnValue(createMockCanvasRenderingContext2D())
  el.getBoundingClientRect = vi
    .fn()
    .mockReturnValue({ left: 0, top: 0, width: 800, height: 600 })
  document.body.append(el)
  const canvas = new LGraphCanvas(el, graph, { skip_render: true })
  canvases.push(canvas)
  return canvas
}

interface Fixture {
  rootGraph: LGraph
  original: SubgraphNode
  copy: SubgraphNode
  upstream: LGraphNode
  downstream: LGraphNode
  sharedInboundReroute: Reroute
  originalDefId: string
  copyDefId: string
  originalInLinkId: LinkId
  originalOutLinkId: LinkId
  copyInLinkId: LinkId
}

function buildFixture(): Fixture {
  const rootGraph = new LGraph()
  rootGraph.id = createUuidv4()
  registerTestSubgraphNodeTypes(rootGraph)
  const canvas = createDocumentAttachedCanvas(rootGraph)

  const subgraph = rootGraph.createSubgraph(
    createTestSubgraphData({ name: 'QA4 Subgraph' }),
  )

  const interior = LiteGraph.createNode(INTERIOR_TYPE)!
  subgraph.add(interior)
  subgraph.addInput('image', 'IMAGE').connect(interior.inputs[1], interior)
  subgraph.addOutput('result', 'NUMBER')
  subgraph.outputNode.slots[0].connect(interior.outputs[0], interior)

  const original = LiteGraph.createNode(subgraph.id)
  if (!(original instanceof SubgraphNode))
    throw new Error('Expected the subgraph type to build a SubgraphNode')
  rootGraph.add(original)

  expect(
    promoteValueWidgetViaSubgraphInput(
      original,
      interior,
      interior.widgets![0],
    ),
  ).toStrictEqual({ ok: true })

  const upstream = LiteGraph.createNode(PLAIN_TYPE)!
  rootGraph.add(upstream)
  const downstream = LiteGraph.createNode(PLAIN_TYPE)!
  rootGraph.add(downstream)

  const inbound = upstream.connect(0, original, 0)!
  const reroute = rootGraph.createReroute([200, 200], inbound)!
  const outbound = original.connect(0, downstream, 0)!

  useWidgetValueStore().setValue(original.inputs[1].widgetId!, ORIGINAL_SEED)

  canvas.copyToClipboard([original])
  const ctrlShiftVPasteReattachingInputs: Parameters<
    LGraphCanvas['_pasteFromClipboard']
  >[0] = {
    connectInputs: true,
    position: [700, 700],
  }
  const pasted = canvas._pasteFromClipboard(ctrlShiftVPasteReattachingInputs)
  const copy = pasted?.created.find(
    (item): item is SubgraphNode => item instanceof SubgraphNode,
  )
  if (!copy) throw new Error('Expected a pasted SubgraphNode')

  return {
    rootGraph,
    original,
    copy,
    upstream,
    downstream,
    sharedInboundReroute: reroute,
    originalDefId: subgraph.id,
    copyDefId: copy.type,
    originalInLinkId: inbound.id,
    originalOutLinkId: outbound.id,
    copyInLinkId: copy.inputs[0].link!,
  }
}

function promotedSeed(host: SubgraphNode): unknown {
  return host.getWidgetFromSlot(host.inputs[1])?.value
}

function storedWidgets(graph: LGraph, host: SubgraphNode) {
  return useWidgetValueStore()
    .getNodeWidgets(graph.id, host.id)
    .map(({ name, value }) => ({ name, value }))
}

function orderIndependentTerminalState(f: Fixture) {
  return {
    remainingNodes: f.rootGraph.nodes.map((node) => String(node.id)),
    remainingDefinitions: f.rootGraph.subgraphs.size,
    remainingLinks: [...f.rootGraph.links.keys()],
    remainingFloatingLinks: [...f.rootGraph.floatingLinks.keys()],
    remainingReroutes: [...f.rootGraph.reroutes.values()].map((reroute) => ({
      linkIds: [...reroute.linkIds],
      floatingLinkIds: [...reroute.floatingLinkIds],
    })),
    originalWidgetStates: storedWidgets(f.rootGraph, f.original),
    copyWidgetStates: storedWidgets(f.rootGraph, f.copy),
  }
}

describe('subgraph copy/paste then delete in both orders', () => {
  beforeEach(() => {
    LiteGraph.registerNodeType(INTERIOR_TYPE, PromotableSeedInteriorNode)
    LiteGraph.registerNodeType(PLAIN_TYPE, PlainNode)
  })

  function releaseCanvasDocumentKeyupListeners() {
    for (const canvas of canvases.splice(0)) {
      canvas.unbindEvents()
      canvas.canvas.remove()
    }
  }

  afterEach(releaseCanvasDocumentKeyupListeners)

  it('pastes an independent instance that shares the original reroute', () => {
    const f = buildFixture()

    expect(
      f.copyDefId,
      'paste clones the subgraph definition, so the two instances use distinct definitions',
    ).not.toBe(f.originalDefId)
    expect(f.rootGraph.subgraphs.size).toBe(2)
    expect(f.copy.subgraph).not.toBe(f.original.subgraph)
    expect(f.copy.subgraph.nodes).toHaveLength(1)

    expect(
      promotedSeed(f.copy),
      'the promoted value rides across the copy/paste',
    ).toBe(ORIGINAL_SEED)
    expect(
      f.copy.inputs[1].widgetId,
      "the copy's widget id is keyed by the pasted node id",
    ).not.toBe(f.original.inputs[1].widgetId)

    expect(
      [...f.sharedInboundReroute.linkIds],
      'one reroute carries both inbound links',
    ).toStrictEqual([f.originalInLinkId, f.copyInLinkId])
    expect(
      LLink.getReroutes(f.rootGraph, f.rootGraph.getLink(f.copyInLinkId)!),
    ).toStrictEqual([f.sharedInboundReroute])

    expect(
      f.copy.outputs[0].links ?? [],
      'only inbound links are serialised, so the copy has no outbound link',
    ).toHaveLength(0)

    expect(
      [...f.sharedInboundReroute.floatingLinkIds],
      'the reroute claims no phantom floating link at paste time',
    ).toStrictEqual([])
    expect(f.rootGraph.floatingLinks.size).toBe(0)
  })

  it('leaves the copy whole when the original is deleted first', () => {
    const f = buildFixture()
    useWidgetValueStore().setValue(f.copy.inputs[1].widgetId!, COPY_SEED)

    f.rootGraph.remove(f.original)

    expect(
      f.rootGraph.subgraphs.has(f.originalDefId),
      "only the original's definition is released",
    ).toBe(false)
    expect(f.rootGraph.subgraphs.get(f.copyDefId)).toBe(f.copy.subgraph)
    expect(f.copy.isDetached).toBe(false)
    expect(f.original.isDetached).toBe(true)
    expect(f.rootGraph.nodes).toContain(f.copy)
    expect(f.rootGraph.nodes).not.toContain(f.original)
    expect(f.rootGraph.getNodeById(f.original.id)).toBeNull()

    expect(
      promotedSeed(f.copy),
      "the copy's promoted value is untouched by its sibling's removal",
    ).toBe(COPY_SEED)

    expect(
      [...f.sharedInboundReroute.linkIds],
      "the shared reroute survives holding only the copy's link",
    ).toStrictEqual([f.copyInLinkId])
    const copyInLink = f.rootGraph.getLink(f.copyInLinkId)
    expect(copyInLink).toMatchObject({
      origin_id: f.upstream.id,
      target_id: f.copy.id,
      parentId: f.sharedInboundReroute.id,
    })
    expect(LLink.getReroutes(f.rootGraph, copyInLink!)).toStrictEqual([
      f.sharedInboundReroute,
    ])
    expect(f.upstream.outputs[0].links).toStrictEqual([f.copyInLinkId])

    expect(f.rootGraph.getLink(f.originalInLinkId)).toBeUndefined()
    expect(
      f.rootGraph.getLink(f.originalOutLinkId),
      "the original's outbound link goes with it",
    ).toBeUndefined()
    expect(f.downstream.inputs[0].link).toBeNull()

    expect(
      storedWidgets(f.rootGraph, f.original),
      "the deleted host's promoted widget states are released, not leaked",
    ).toStrictEqual([])
  })

  it('leaves the original whole when the copy is deleted first', () => {
    const f = buildFixture()
    useWidgetValueStore().setValue(f.copy.inputs[1].widgetId!, COPY_SEED)

    f.rootGraph.remove(f.copy)

    expect(f.rootGraph.subgraphs.has(f.copyDefId)).toBe(false)
    expect(f.rootGraph.subgraphs.get(f.originalDefId)).toBe(f.original.subgraph)
    expect(f.original.isDetached).toBe(false)
    expect(f.copy.isDetached).toBe(true)
    expect(f.rootGraph.nodes).toContain(f.original)
    expect(f.rootGraph.nodes).not.toContain(f.copy)
    expect(f.rootGraph.getNodeById(f.copy.id)).toBeNull()

    expect(promotedSeed(f.original)).toBe(ORIGINAL_SEED)

    expect([...f.sharedInboundReroute.linkIds]).toStrictEqual([
      f.originalInLinkId,
    ])
    const originalInLink = f.rootGraph.getLink(f.originalInLinkId)
    expect(originalInLink).toMatchObject({
      origin_id: f.upstream.id,
      target_id: f.original.id,
      parentId: f.sharedInboundReroute.id,
    })
    expect(LLink.getReroutes(f.rootGraph, originalInLink!)).toStrictEqual([
      f.sharedInboundReroute,
    ])
    expect(f.upstream.outputs[0].links).toStrictEqual([f.originalInLinkId])

    expect(
      f.rootGraph.getLink(f.originalOutLinkId),
      "the original's outbound link is unrelated to the copy and stays put",
    ).toMatchObject({
      origin_id: f.original.id,
      target_id: f.downstream.id,
    })
    expect(f.downstream.inputs[0].link).toBe(f.originalOutLinkId)

    expect(f.rootGraph.getLink(f.copyInLinkId)).toBeUndefined()

    expect(
      storedWidgets(f.rootGraph, f.copy),
      "the deleted copy's widget states are released, not leaked",
    ).toStrictEqual([])
  })

  it('reaches the same terminal state whichever instance is deleted first', () => {
    const originalFirst = buildFixture()
    useWidgetValueStore().setValue(
      originalFirst.copy.inputs[1].widgetId!,
      COPY_SEED,
    )
    originalFirst.rootGraph.remove(originalFirst.original)
    originalFirst.rootGraph.remove(originalFirst.copy)

    const copyFirst = buildFixture()
    useWidgetValueStore().setValue(
      copyFirst.copy.inputs[1].widgetId!,
      COPY_SEED,
    )
    copyFirst.rootGraph.remove(copyFirst.copy)
    copyFirst.rootGraph.remove(copyFirst.original)

    expect(orderIndependentTerminalState(copyFirst)).toStrictEqual(
      orderIndependentTerminalState(originalFirst),
    )

    const [floatingId] = [...originalFirst.rootGraph.floatingLinks.keys()]
    expect(floatingId).toBeDefined()
    expect(
      orderIndependentTerminalState(originalFirst),
      'both hosts and real links are gone, both widget states released, and the reroute survives on a real floating link',
    ).toStrictEqual({
      remainingNodes: [
        String(originalFirst.upstream.id),
        String(originalFirst.downstream.id),
      ],
      remainingDefinitions: 0,
      remainingLinks: [],
      remainingFloatingLinks: [floatingId],
      remainingReroutes: [{ linkIds: [], floatingLinkIds: [floatingId] }],
      originalWidgetStates: [],
      copyWidgetStates: [],
    })
  })
})
