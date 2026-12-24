// BE-29908 follow-up (CodeRabbit on #25948, discussion_r5041938919): the
// read-only divergence check behind `appliedDocSequence` must also see
// subgraph interiors, resolved through the document-to-live id pairing.
import { mint } from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ExportedSubgraph } from '@comfyorg/graph-model/serialisation'
import { beforeEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { Subgraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import { LiveGraphApplier } from './liveGraphApplier'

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

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5046347750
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
