// BE-29908 follow-up (CodeRabbit on #25948, discussion_r5041938919): the
// read-only divergence check behind `appliedDocSequence` must also see
// subgraph interiors, resolved through the document-to-live id pairing.
import { mint } from '@comfyorg/comfy-multi-player'
import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ExportedSubgraph } from '@comfyorg/graph-model/serialisation'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import {
  LGraph,
  LGraphNode,
  LiteGraph,
  LLink,
} from '@/lib/litegraph/src/litegraph'
import type { Subgraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import { LiveGraphApplier } from './liveGraphApplier'
import type { FrameChanges } from './liveGraphApplier'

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

function addInterior(
  subgraph: Subgraph,
  id: number,
  type = 'Sink',
): LGraphNode {
  const node = LiteGraph.createNode(type)!
  node.id = toNodeId(id)
  subgraph.add(node)
  return node
}

function definitionWith(
  subgraph: Subgraph,
  ids: readonly number[],
): ExportedSubgraph {
  const definition = subgraph.asSerialisable()
  const template = definition.nodes.at(0)
  if (!template) throw new Error('definition has no interior to copy')
  definition.nodes = ids.map((id) => ({ ...template, id }))
  return definition
}

function rootWithHost() {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({ rootGraph: graph })
  graph.subgraphs.set(subgraph.id, subgraph)
  graph.add(createTestSubgraphNode(subgraph, { id: 10 }))
  return { graph, subgraph }
}

function docWith(type: string, definitions: ExportedSubgraph[]) {
  return mint(
    {
      nodes: [{ id: 10, type }],
      links: [],
      definitions: { subgraphs: definitions },
    },
    { types: {} },
  )
}

describe('LiveGraphApplier.holdsEntitiesAbsentFrom over subgraph interiors', () => {
  beforeEach(() => {
    LiteGraph.registerNodeType('Sink', SinkNode)
    LiteGraph.registerNodeType('Pipe', PipeNode)
  })

  it('reports an interior link whose document key joins different nodes', () => {
    const { graph, subgraph } = rootWithHost()
    const [a, b, c] = [1, 2, 3].map((id) => addInterior(subgraph, id, 'Pipe'))
    const link = a.connect(0, b, 0)!
    const definition = subgraph.asSerialisable()
    const matching = docWith(subgraph.id, [definition])
    const rewired = docWith(subgraph.id, [
      {
        ...definition,
        nodes: definition.nodes.map((node) => ({
          ...node,
          inputs: node.inputs?.map((input) => ({
            ...input,
            link: node.id === c.id ? link.id : null,
          })),
        })),
        links: definition.links?.map((entry) => ({
          ...entry,
          target_id: c.id,
        })),
      },
    ])
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    expect(subgraph.links.has(link.id)).toBe(true)
    expect(applier.holdsEntitiesAbsentFrom(matching)).toBe(false)
    expect(applier.holdsEntitiesAbsentFrom(rewired)).toBe(true)
  })

  it('pairs renumbered interiors with the document instead of reporting them absent', () => {
    const { graph, subgraph } = rootWithHost()
    addInterior(subgraph, 3)
    addInterior(subgraph, 4)
    const doc = docWith(subgraph.id, [definitionWith(subgraph, [7, 8])])
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    expect(applier.holdsEntitiesAbsentFrom(doc)).toBe(false)
  })

  it('reports an interior node the document definition lacks, and changes nothing', () => {
    const { graph, subgraph } = rootWithHost()
    addInterior(subgraph, 7)
    addInterior(subgraph, 99)
    const doc = docWith(subgraph.id, [definitionWith(subgraph, [99])])
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    expect(applier.holdsEntitiesAbsentFrom(doc)).toBe(true)
    expect(applier.holdsEntitiesAbsentFrom(doc)).toBe(true)
    expect(subgraph.nodes.map((node) => Number(node.id))).toEqual([7, 99])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5042574505
  it('reports a renumbered interior whose type differs from its document pair', () => {
    const { graph, subgraph } = rootWithHost()
    addInterior(subgraph, 21, 'Pipe')
    addInterior(subgraph, 22, 'Pipe')
    const definition = subgraph.asSerialisable()
    const [pipe] = definition.nodes
    const doc = docWith(subgraph.id, [
      { ...definition, nodes: [pipe, { ...pipe, id: 23, type: 'Sink' }] },
    ])
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    expect(applier.holdsEntitiesAbsentFrom(doc)).toBe(true)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5042641861
  it('reports a subgraph input link the document holds from another input slot', () => {
    const graph = new LGraph()
    const subgraph = createTestSubgraph({
      rootGraph: graph,
      inputs: [
        { name: 'a', type: 'INT' },
        { name: 'b', type: 'INT' },
      ],
    })
    graph.subgraphs.set(subgraph.id, subgraph)
    graph.add(createTestSubgraphNode(subgraph, { id: 10 }))
    const pipe = addInterior(subgraph, 21, 'Pipe')
    subgraph.inputNode.slots[0].connect(pipe.inputs[0], pipe)
    const definition = subgraph.asSerialisable()
    const matching = docWith(subgraph.id, [definition])
    const rewired = docWith(subgraph.id, [
      {
        ...definition,
        links: definition.links?.map((link) => ({ ...link, origin_slot: 1 })),
      },
    ])
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    expect(applier.holdsEntitiesAbsentFrom(matching)).toBe(false)
    expect(applier.holdsEntitiesAbsentFrom(rewired)).toBe(true)
  })

  it('follows a nested definition referenced from an interior host', () => {
    const { graph, subgraph: outer } = rootWithHost()
    const inner = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(inner.id, inner)
    addInterior(inner, 7)
    addInterior(inner, 99)
    outer.add(createTestSubgraphNode(inner, { id: 20, parentGraph: outer }))
    const outerDefinition = outer.asSerialisable()
    const stale = docWith(outer.id, [
      outerDefinition,
      definitionWith(inner, [99]),
    ])
    const matching = docWith(outer.id, [
      outerDefinition,
      definitionWith(inner, [7, 99]),
    ])
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    expect(applier.holdsEntitiesAbsentFrom(stale)).toBe(true)
    expect(applier.holdsEntitiesAbsentFrom(matching)).toBe(false)
  })

  /** Deletes interior node `nodeId` from `doc`'s copy of `definitionId`. */
  function deleteInterior(doc: Y.Doc, definitionId: string, nodeId: number) {
    const definition = doc.getMap<unknown>('definitions').get(definitionId)
    if (!(definition instanceof Y.Map)) throw new Error('no definition')
    const nodes = definition.get('nodes')
    if (!(nodes instanceof Y.Map)) throw new Error('no interiors')
    nodes.delete(String(nodeId))
  }

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043062704
  it('tells an interior the document deleted from one it never held', () => {
    const { graph, subgraph } = rootWithHost()
    addInterior(subgraph, 7)
    addInterior(subgraph, 99)
    const neverHeld = docWith(subgraph.id, [definitionWith(subgraph, [99])])
    const deleted = docWith(subgraph.id, [definitionWith(subgraph, [7, 99])])
    deleteInterior(deleted, subgraph.id, 7)
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    expect(applier.absenceFrom(neverHeld)).toBe('unconfirmed')
    expect(applier.absenceFrom(deleted)).toBe('removed')
  })

  it('reads a recorded deletion under the document id a renumbered interior pairs with', () => {
    const { graph, subgraph } = rootWithHost()
    addInterior(subgraph, 8)
    addInterior(subgraph, 99)
    const doc = docWith(subgraph.id, [definitionWith(subgraph, [7, 99])])
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    applier.applyChanges(
      doc,
      {
        nodes: new Map(),
        widgets: new Map(),
        resyncNodes: new Map(),
        links: new Set(),
        interiorDefinitions: new Set([subgraph.id]),
      },
      { actor: 'peer', opIds: [] },
    )
    deleteInterior(doc, subgraph.id, 7)

    expect(subgraph.nodes.map((node) => Number(node.id))).toEqual([8, 99])
    expect(applier.absenceFrom(doc)).toBe('removed')
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043091525
  it('never pairs a live interior the document deleted with a same-type replacement', () => {
    const { graph, subgraph } = rootWithHost()
    addInterior(subgraph, 21, 'Pipe')
    addInterior(subgraph, 22, 'Pipe')
    const definition = subgraph.asSerialisable()
    const [pipe] = definition.nodes
    const doc = docWith(subgraph.id, [
      { ...definition, nodes: [...definition.nodes, { ...pipe, id: 23 }] },
    ])
    deleteInterior(doc, subgraph.id, 22)
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    expect(applier.absenceFrom(doc)).toBe('removed')
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043062715
  it('keeps the slot index for a subgraph input name declared twice', () => {
    const graph = new LGraph()
    const subgraph = createTestSubgraph({
      rootGraph: graph,
      inputs: [
        { name: 'x', type: 'INT' },
        { name: 'x', type: 'INT' },
      ],
    })
    graph.subgraphs.set(subgraph.id, subgraph)
    graph.add(createTestSubgraphNode(subgraph, { id: 10 }))
    const pipe = addInterior(subgraph, 21, 'Pipe')
    subgraph.inputNode.slots[1].connect(pipe.inputs[0], pipe)
    const doc = docWith(subgraph.id, [subgraph.asSerialisable()])
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    expect(subgraph.inputs.map((input) => input.name)).toEqual(['x', 'x'])
    expect(applier.absenceFrom(doc)).toBe('none')
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043091516
  it("reads a nested definition's input names when matching its links", () => {
    const { graph, subgraph: outer } = rootWithHost()
    const inner = createTestSubgraph({
      rootGraph: graph,
      inputs: [
        { name: 'a', type: 'INT' },
        { name: 'b', type: 'INT' },
      ],
    })
    graph.subgraphs.set(inner.id, inner)
    const pipe = addInterior(inner, 21, 'Pipe')
    inner.inputNode.slots[0].connect(pipe.inputs[0], pipe)
    outer.add(createTestSubgraphNode(inner, { id: 20, parentGraph: outer }))
    const innerDefinition = inner.asSerialisable()
    const reordered: ExportedSubgraph = {
      ...innerDefinition,
      inputs: [...(innerDefinition.inputs ?? [])].reverse(),
    }
    const nested = (definition: ExportedSubgraph) =>
      docWith(outer.id, [
        {
          ...outer.asSerialisable(),
          definitions: { subgraphs: [definition] },
        },
      ])
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    expect(applier.absenceFrom(nested(innerDefinition))).toBe('none')
    expect(applier.absenceFrom(nested(reordered))).toBe('unconfirmed')
  })
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043629518
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5048032294
describe('LiveGraphApplier.absenceFrom over renumbered interior links', () => {
  const LINK_ID_OFFSET = 500

  beforeEach(() => {
    LiteGraph.registerNodeType('Pipe', PipeNode)
  })

  /** Two wired interiors, and the definition with its link ids moved. */
  function renumberedPipes() {
    const { graph, subgraph } = rootWithHost()
    const a = addInterior(subgraph, 1, 'Pipe')
    const b = addInterior(subgraph, 2, 'Pipe')
    addInterior(subgraph, 3, 'Pipe')
    const live = a.connect(0, b, 0)!
    const definition = subgraph.asSerialisable()
    const move = (id: number) => id + LINK_ID_OFFSET
    const renumbered: ExportedSubgraph = {
      ...definition,
      nodes: definition.nodes.map((node) => ({
        ...node,
        inputs: node.inputs?.map((input) => ({
          ...input,
          link: typeof input.link === 'number' ? move(input.link) : null,
        })),
      })),
      links: definition.links?.map((entry) => ({
        ...entry,
        id: move(entry.id),
      })),
    }
    return {
      graph,
      subgraph,
      live,
      docKey: String(move(Number(live.id))),
      doc: () => docWith(subgraph.id, [renumbered]),
    }
  }

  function applyFrame(
    applier: LiveGraphApplier,
    doc: Y.Doc,
    definitionId: string,
    ownDeletions?: ReturnType<typeof Y.createDeleteSet>,
  ) {
    applier.applyChanges(
      doc,
      {
        nodes: new Map(),
        widgets: new Map(),
        resyncNodes: new Map(),
        links: new Set(),
        interiorDefinitions: new Set([definitionId]),
      },
      { actor: 'peer', opIds: [] },
      'merge',
      ownDeletions,
    )
  }

  /** Deletes interior link `key`, returning what the deletion deleted. */
  function deleteInteriorLink(doc: Y.Doc, definitionId: string, key: string) {
    const definition = doc.getMap<unknown>('definitions').get(definitionId)
    if (!(definition instanceof Y.Map)) throw new Error('no definition')
    const links = definition.get('links')
    if (!(links instanceof Y.Map) || !links.has(key))
      throw new Error(`no interior link ${key}`)
    let deleted = Y.createDeleteSet()
    const capture = (transaction: Y.Transaction) => {
      deleted = transaction.deleteSet
    }
    doc.on('afterTransaction', capture)
    links.delete(key)
    doc.off('afterTransaction', capture)
    return deleted
  }

  /** A new copy of `doc` with the same history, as a reopened tab gets. */
  function reopened(doc: Y.Doc): Y.Doc {
    const copy = new Y.Doc()
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc))
    return copy
  }

  it('matches a renumbered link to the document before anything is deleted', () => {
    const { graph, subgraph, live, docKey, doc } = renumberedPipes()
    const document = doc()
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    applyFrame(applier, document, subgraph.id)

    expect(String(live.id)).not.toBe(docKey)
    expect(applier.absenceFrom(document)).toBe('none')
  })

  it('reads a deleted document link the canvas holds under another id as removed', () => {
    const { graph, subgraph, live, docKey, doc } = renumberedPipes()
    const document = doc()
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    applyFrame(applier, document, subgraph.id)
    deleteInteriorLink(document, subgraph.id, docKey)

    expect(subgraph.links.has(live.id)).toBe(true)
    expect(applier.absenceFrom(document)).toBe('removed')
  })

  it('keeps the pairing for a reopened copy of the same document history', () => {
    const { graph, subgraph, docKey, doc } = renumberedPipes()
    const document = doc()
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    applyFrame(applier, document, subgraph.id)
    deleteInteriorLink(document, subgraph.id, docKey)
    const copy = reopened(document)

    expect(applier.absenceFrom(copy)).toBe('removed')
    applyFrame(applier, copy, subgraph.id)
    expect(applier.absenceFrom(copy)).toBe('removed')
  })

  it('never guesses the pairing when no frame of this document recorded it', () => {
    const { graph, subgraph, docKey, doc } = renumberedPipes()
    const document = doc()
    deleteInteriorLink(document, subgraph.id, docKey)
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    expect(applier.absenceFrom(document)).toBe('unconfirmed')
    applyFrame(applier, document, subgraph.id)
    expect(applier.absenceFrom(document)).toBe('unconfirmed')
  })

  it('never reuses a pairing for another workflow with the same definition and link ids', () => {
    const { graph, subgraph, docKey, doc } = renumberedPipes()
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    applyFrame(applier, doc(), subgraph.id)
    const unrelated = doc()
    deleteInteriorLink(unrelated, subgraph.id, docKey)

    expect(applier.absenceFrom(unrelated)).toBe('unconfirmed')
  })

  it('reads an unrelated local link as unconfirmed when the paired one is gone', () => {
    const { graph, subgraph, live, docKey, doc } = renumberedPipes()
    const document = doc()
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    applyFrame(applier, document, subgraph.id)
    subgraph.removeLink(live.id)
    const [a, , c] = subgraph.nodes
    a.connect(0, c, 0)
    deleteInteriorLink(document, subgraph.id, docKey)

    expect(applier.absenceFrom(document)).toBe('unconfirmed')
  })

  it("forgets the pairing when this tab's own ops deleted the link", () => {
    const { graph, subgraph, docKey, doc } = renumberedPipes()
    const document = doc()
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    applyFrame(applier, document, subgraph.id)
    const own = deleteInteriorLink(document, subgraph.id, docKey)
    applyFrame(applier, document, subgraph.id, own)

    expect(applier.absenceFrom(document, own)).toBe('unconfirmed')
    expect(applier.absenceFrom(reopened(document))).toBe('unconfirmed')
  })
})

describe('LiveGraphApplier.applyChanges over a deleted boundary link', () => {
  beforeEach(() => {
    LiteGraph.registerNodeType('Pipe', PipeNode)
  })

  function applyDelete(
    graph: LGraph,
    subgraph: Subgraph,
    live: LLink,
    interiorLinkDeleteRecords?: FrameChanges['interiorLinkDeleteRecords'],
  ) {
    const emptied = subgraph.asSerialisable()
    emptied.links = []
    const doc = docWith(subgraph.id, [emptied])
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    applier.applyChanges(
      doc,
      {
        nodes: new Map(),
        widgets: new Map(),
        resyncNodes: new Map(),
        links: new Set(),
        interiorDefinitions: new Set([subgraph.id]),
        interiorLinkDeleteRecords,
        interiorLinkDeletes: new Map([
          [subgraph.id, new Set([String(live.id)])],
        ]),
      },
      { actor: 'peer', opIds: [] },
      'merge',
    )
  }

  it('notifies the input when its pass-through link is deleted', () => {
    const { graph, subgraph } = rootWithHost()
    subgraph.addInput('in', 'INT')
    subgraph.addOutput('out', 'INT')
    const input = subgraph.inputs[0]
    const live = new LLink(
      toLinkId(32),
      'INT',
      SUBGRAPH_INPUT_ID,
      0,
      SUBGRAPH_OUTPUT_ID,
      0,
    )
    subgraph._addLink(live)
    input.linkIds.push(live.id)
    subgraph.outputs[0].linkIds.push(live.id)
    const disconnected = vi.fn()
    input.events.addEventListener('input-disconnected', disconnected)
    const version = subgraph._version

    applyDelete(graph, subgraph, live)

    expect(subgraph._version).toBeGreaterThan(version)
    expect(input.linkIds).toEqual([])
    expect(subgraph.outputs[0].linkIds).toEqual([])
    expect(disconnected).toHaveBeenCalledOnce()
  })

  it('keeps the input and its other link when a pass-through link is deleted', () => {
    const { graph, subgraph } = rootWithHost()
    const pipe = addInterior(subgraph, 1, 'Pipe')
    subgraph.addInput('in', 'INT')
    subgraph.addOutput('out', 'INT')
    const input = subgraph.inputs[0]
    input.connect(pipe.inputs[0], pipe)
    const kept = input.linkIds[0]
    const live = new LLink(
      toLinkId(32),
      'INT',
      SUBGRAPH_INPUT_ID,
      0,
      SUBGRAPH_OUTPUT_ID,
      0,
    )
    subgraph._addLink(live)
    input.linkIds.push(live.id)
    subgraph.outputs[0].linkIds.push(live.id)
    const disconnected = vi.fn()
    input.events.addEventListener('input-disconnected', disconnected)

    applyDelete(graph, subgraph, live)

    expect(subgraph.links.has(live.id)).toBe(false)
    expect(input.linkIds).toEqual([kept])
    expect(subgraph.links.has(kept)).toBe(true)
    expect(pipe.inputs[0].link).toBe(kept)
    expect(subgraph.outputs[0].linkIds).toEqual([])
    expect(disconnected).toHaveBeenCalledOnce()
  })

  function deleteBoundaryOutput(
    references: number,
    records?: (
      definition: string,
      id: LinkId,
    ) => FrameChanges['interiorLinkDeleteRecords'],
    changed = vi.fn(),
  ) {
    const { graph, subgraph } = rootWithHost()
    const pipe = addInterior(subgraph, 1, 'Pipe')
    subgraph.addOutput('out', 'INT')
    subgraph.outputs[0].connect(pipe.outputs[0], pipe)
    const live = subgraph.links.get(subgraph.outputs[0].linkIds[0])!
    pipe.onConnectionsChange = changed
    // Loading normalizes duplicates; a repeated live reference arises only at runtime.
    subgraph.outputs[0].linkIds.push(
      ...Array<LinkId>(references - 1).fill(live.id),
    )
    applyDelete(graph, subgraph, live, records?.(subgraph.id, live.id))
    return { subgraph, live, changed }
  }

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5053765442
  it.for([
    { label: 'single', references: 1 },
    { label: 'duplicate', references: 2 },
  ])(
    'disconnects a $label output reference through the slot once',
    ({ references }) => {
      const { subgraph, live, changed } = deleteBoundaryOutput(references)

      expect(changed).toHaveBeenCalledExactlyOnceWith(
        NodeSlotType.OUTPUT,
        0,
        false,
        live,
        subgraph.outputs[0],
      )
      expect(subgraph.links.has(live.id)).toBe(false)
      expect(subgraph.outputs[0].linkIds).toEqual([])
      expect(subgraph.outputs[0].isConnected).toBe(false)
    },
  )

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5062429289
  it('clears the output slot when the origin callback throws', () => {
    const throwing = vi.fn(() => {
      throw new Error('extension callback failed')
    })
    const { subgraph, live } = deleteBoundaryOutput(1, undefined, throwing)

    expect(throwing).toHaveBeenCalledOnce()
    expect(subgraph.links.has(live.id)).toBe(false)
    expect(subgraph.outputs[0].linkIds).toEqual([])
    expect(subgraph.outputs[0].isConnected).toBe(false)
  })

  it('leaves an output link alone when its delete record does not resolve', () => {
    const { subgraph, live, changed } = deleteBoundaryOutput(
      1,
      (definition, id) => {
        const record = {
          id,
          origin: '999',
          originSlot: 0,
          target: '-20',
          targetSlot: 0,
        }
        const io = { inputs: [], outputs: ['out'] }
        return new Map([
          [definition, new Map([[String(id), [{ link: record, io }]]])],
        ])
      },
    )

    expect(changed).not.toHaveBeenCalled()
    expect(subgraph.links.get(live.id)).toBe(live)
    expect(subgraph.outputs[0].linkIds).toEqual([live.id])
  })
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5053765437
describe('LiveGraphApplier.applyChanges over a dropped renumbered output link', () => {
  beforeEach(() => {
    LiteGraph.registerNodeType('Pipe', PipeNode)
  })

  it.for<{
    mode: string
    reshape: (definition: ExportedSubgraph) => void
  }>([
    { mode: 'unchanged', reshape: () => {} },
    {
      mode: 'renamed',
      reshape: (definition) => {
        definition.outputs![0].name = 'renamed'
      },
    },
    {
      mode: 'reordered',
      reshape: (definition) => {
        definition.outputs!.reverse()
        definition.links![0].target_slot = 0
      },
    },
  ])(
    'removes it and keeps the sibling when outputs are $mode',
    ({ reshape }) => {
      const { graph, subgraph } = rootWithHost()
      const pipe = addInterior(subgraph, 1, 'Pipe')
      subgraph.addOutput('first', 'INT')
      subgraph.addOutput('second', 'INT')
      subgraph.outputs[0].connect(pipe.outputs[0], pipe)
      subgraph.outputs[1].connect(pipe.outputs[0], pipe)
      const dropped = subgraph.outputs[0].linkIds[0]
      const kept = subgraph.outputs[1].linkIds[0]
      const replacement = subgraph.asSerialisable()
      replacement.links = (replacement.links ?? []).filter(
        (link) => link.id === kept,
      )
      reshape(replacement)
      const doc = docWith(subgraph.id, [replacement])
      const applier = new LiveGraphApplier({ getGraph: () => graph })
      // The document numbered the dropped link 99; the canvas renumbered it.
      const key = '99'

      applier.applyChanges(
        doc,
        {
          nodes: new Map(),
          widgets: new Map(),
          resyncNodes: new Map(),
          links: new Set(),
          interiorDefinitions: new Set([subgraph.id]),
          interiorLinkDeletes: new Map([[subgraph.id, new Set([key])]]),
          interiorLinkDeleteRecords: new Map([
            [
              subgraph.id,
              new Map([
                [
                  key,
                  [
                    {
                      link: {
                        id: 99,
                        origin: '1',
                        originSlot: 0,
                        target: '-20',
                        targetSlot: 0,
                      },
                      io: { inputs: [], outputs: ['first', 'second'] },
                    },
                  ],
                ],
              ]),
            ],
          ]),
        },
        { actor: 'peer', opIds: [] },
        'merge',
      )

      expect(subgraph.links.has(dropped)).toBe(false)
      expect(subgraph.links.has(kept)).toBe(true)
      const byName = Object.fromEntries(
        subgraph.outputs.map((output) => [output.name, output.linkIds]),
      )
      expect(byName).toEqual({ first: [], second: [kept] })
    },
  )
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043 (oploop1635-inbound-1):
// a document link from an interior node into a boundary output was skipped,
// so a host-added output wire never reached an open canvas.
describe('LiveGraphApplier.applyChanges over an added boundary output link', () => {
  beforeEach(() => {
    LiteGraph.registerNodeType('Pipe', PipeNode)
  })

  function addBoundaryOutput(targetSlot = 0) {
    const { graph, subgraph } = rootWithHost()
    const pipe = addInterior(subgraph, 1, 'Pipe')
    subgraph.addOutput('first', 'INT')
    subgraph.addOutput('second', 'INT')
    subgraph.outputs[1].connect(pipe.outputs[0], pipe)
    const kept = subgraph.outputs[1].linkIds[0]
    const definition = subgraph.asSerialisable()
    definition.links = [
      ...(definition.links ?? []),
      {
        id: 50,
        origin_id: pipe.id,
        origin_slot: 0,
        target_id: -20,
        target_slot: targetSlot,
        type: 'INT',
      },
    ]
    const doc = docWith(subgraph.id, [definition])
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    const apply = () =>
      applier.applyChanges(
        doc,
        {
          nodes: new Map(),
          widgets: new Map(),
          resyncNodes: new Map(),
          links: new Set(),
          interiorLinkAdds: new Map([[subgraph.id, new Set(['50'])]]),
        },
        { actor: 'peer', opIds: [] },
        'merge',
      )
    return { subgraph, pipe, kept, apply }
  }

  it('connects the declared output and keeps the sibling', () => {
    const { subgraph, pipe, kept, apply } = addBoundaryOutput()

    apply()

    const [added] = subgraph.outputs[0].linkIds
    expect(subgraph.links.get(added)).toMatchObject({
      origin_id: pipe.id,
      origin_slot: 0,
      target_slot: 0,
    })
    expect(subgraph.outputs[1].linkIds).toEqual([kept])
  })

  it('leaves the output alone when the frame replays', () => {
    const { subgraph, apply } = addBoundaryOutput()
    apply()
    const first = [...subgraph.outputs[0].linkIds]
    const linkCount = subgraph.links.size

    apply()

    expect(subgraph.outputs[0].linkIds).toEqual(first)
    expect(subgraph.links.size).toBe(linkCount)
  })

  it('builds nothing for an output the definition does not declare', () => {
    const { subgraph, apply } = addBoundaryOutput(5)
    const linkCount = subgraph.links.size

    apply()

    expect(subgraph.links.size).toBe(linkCount)
    expect(subgraph.outputs[0].linkIds).toEqual([])
  })
})
