// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5062429270
// Two definition replacements reach the collector before the canvas takes
// them. Each dropped boundary record carries a slot index from its own
// snapshot, so it must be read against that snapshot's slot names.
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

import { DocChangeCollector } from './docChangeCollector'
import { LiveGraphApplier } from './liveGraphApplier'

class PipeNode extends LGraphNode {
  constructor(title?: string) {
    super(title ?? 'Pipe', 'Pipe')
    this.addInput('in', 'INT')
    this.addOutput('out', 'INT')
  }
}

const PEER = { actor: 'peer', opIds: [] }

type MutableLink = { id: number; target_slot: number }
type MutableOutput = { name: string; linkIds?: number[] }

function liveSetup() {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({ rootGraph: graph })
  graph.subgraphs.set(subgraph.id, subgraph)
  graph.add(createTestSubgraphNode(subgraph, { id: 10 }))
  const pipe = LiteGraph.createNode('Pipe')!
  pipe.id = toNodeId(1)
  subgraph.add(pipe)
  const other = LiteGraph.createNode('Pipe')!
  other.id = toNodeId(2)
  subgraph.add(other)
  subgraph.addOutput('first', 'INT')
  subgraph.addOutput('second', 'INT')
  subgraph.outputs[0].connect(pipe.outputs[0], pipe)
  subgraph.outputs[1].connect(pipe.outputs[0], pipe)
  return { graph, subgraph, pipe, other }
}

/** Mints `definition` on `host` and returns the update the follower gets. */
function replace(host: Y.Doc, definition: ExportedSubgraph): Uint8Array {
  const before = Y.encodeStateVector(host)
  const minted = mint(
    { nodes: [], links: [], definitions: { subgraphs: [definition] } },
    { types: {} },
  )
    .getMap<unknown>('definitions')
    .get(definition.id)
  if (!(minted instanceof Y.Map)) throw new Error('definition did not mint')
  host.getMap<unknown>('definitions').set(definition.id, minted.clone())
  return Y.encodeStateAsUpdate(host, before)
}

/** Snapshot 1 without `first`'s link, its outputs reshaped by `reshape`. */
function withoutFirstLink(
  base: ExportedSubgraph,
  firstId: number,
  reshape: (outputs: MutableOutput[], links: MutableLink[]) => void,
): ExportedSubgraph {
  const next = structuredClone(base)
  next.links = (next.links ?? []).filter((l) => l.id !== firstId)
  const outputs = next.outputs as unknown as MutableOutput[]
  outputs[0].linkIds = []
  reshape(outputs, next.links)
  return next
}

/** `definition` with no boundary links left. */
function withoutLinks(definition: ExportedSubgraph): ExportedSubgraph {
  const next = structuredClone(definition)
  next.links = []
  next.outputs = (next.outputs ?? []).map((output) => ({
    ...output,
    linkIds: [],
  }))
  return next
}

describe('LiveGraphApplier over two deferred boundary replacements', () => {
  beforeEach(() => {
    LiteGraph.registerNodeType('Pipe', PipeNode)
  })

  it.for<{
    order: string
    reshape: (outputs: MutableOutput[], links: MutableLink[]) => void
  }>([
    {
      order: 'reordered then dropped',
      reshape: (outputs, links) => {
        outputs.reverse()
        links[0].target_slot = 0
      },
    },
    { order: 'dropped in the original order', reshape: () => {} },
  ])(
    'deletes both output links and keeps the new connection when $order',
    ({ reshape }) => {
      const { graph, subgraph, other } = liveSetup()
      const [firstId] = subgraph.outputs[0].linkIds
      const [secondId] = subgraph.outputs[1].linkIds
      const base = subgraph.asSerialisable()
      const host = mint(
        {
          nodes: [{ id: 10, type: subgraph.id }],
          links: [],
          definitions: { subgraphs: [base] },
        },
        { types: {} },
      )
      const doc = new Y.Doc()
      const collector = new DocChangeCollector(doc)
      const applier = new LiveGraphApplier({ getGraph: () => graph })
      // The canvas already holds the document's first state.
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(host))
      applier.applyChanges(
        doc,
        collector.take(),
        { actor: 'peer', opIds: [] },
        'merge',
      )
      expect(subgraph.links.size).toBe(2)

      // Snapshot 1 drops `first`'s link; a reorder moves the retained
      // `second` link to slot 0. Snapshot 2 drops `second`'s link too.
      const r1 = withoutFirstLink(base, firstId, reshape)
      Y.applyUpdate(doc, replace(host, r1))
      Y.applyUpdate(doc, replace(host, withoutLinks(r1)))

      // Before the canvas takes either snapshot, the user rewires `first`
      // from another node. The new link joins nothing a deleted record joined.
      const first = subgraph.outputs.find((o) => o.name === 'first')!
      const newLink = first.connect(other.outputs[0], other)
      expect(newLink).toBeDefined()

      const changes = collector.take()
      expect(changes.interiorLinkDeletes?.get(subgraph.id)).toEqual(
        new Set([String(firstId), String(secondId)]),
      )

      applier.applyChanges(doc, changes, { actor: 'peer', opIds: [] }, 'merge')

      expect(subgraph.links.has(firstId)).toBe(false)
      expect(subgraph.links.has(secondId)).toBe(false)
      const byName = Object.fromEntries(
        subgraph.outputs.map((output) => [
          output.name,
          output.linkIds.filter((id) => subgraph.links.has(id)).length,
        ]),
      )
      expect(byName).toEqual({ first: 1, second: 0 })
      expect(first.linkIds).toEqual([newLink!.id])
      expect(subgraph.links.get(newLink!.id)?.origin_id).toBe(other.id)
      const dangling = subgraph.outputs
        .flatMap((output) => output.linkIds)
        .filter((id) => !subgraph.links.has(id))
      expect(dangling).toEqual([])
      collector.destroy()
      doc.destroy()
      host.destroy()
    },
  )

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5063236101
  // A link key dropped, re-added on another slot and dropped again before one
  // take() must still remove the cable the canvas holds under the first record.
  it('removes the original cable when a dropped link key is reused before take()', () => {
    const { graph, subgraph, pipe } = liveSetup()
    const [firstId] = subgraph.outputs[0].linkIds
    const [secondId] = subgraph.outputs[1].linkIds
    const base = subgraph.asSerialisable()
    const host = mint(
      {
        nodes: [{ id: 10, type: subgraph.id }],
        links: [],
        definitions: { subgraphs: [base] },
      },
      { types: {} },
    )
    const doc = new Y.Doc()
    const collector = new DocChangeCollector(doc)
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(host))
    applier.applyChanges(
      doc,
      collector.take(),
      { actor: 'peer', opIds: [] },
      'merge',
    )
    expect(subgraph.links.size).toBe(2)

    // 1. Drop `first`'s link and reorder the outputs to [second, first].
    const reordered = withoutFirstLink(base, firstId, (outputs, links) => {
      outputs.reverse()
      links[0].target_slot = 0
    })
    Y.applyUpdate(doc, replace(host, reordered))
    // 2. Reuse `first`'s key for a link into `second`, now at slot 0.
    const reused = structuredClone(reordered)
    const template = reused.links![0]
    reused.links!.push({ ...template, id: firstId, target_slot: 0 })
    const reusedOutputs = reused.outputs as unknown as MutableOutput[]
    reusedOutputs[0].linkIds = [secondId, firstId]
    Y.applyUpdate(doc, replace(host, reused))
    // 3. Drop the reused key again.
    Y.applyUpdate(doc, replace(host, reordered))

    applier.applyChanges(
      doc,
      collector.take(),
      { actor: 'peer', opIds: [] },
      'merge',
    )

    const sinks = (g: Subgraph) =>
      Object.fromEntries(
        g.outputs.map((output) => [
          output.name,
          output.linkIds.map((id) => {
            const link = g.links.get(id)
            return link && [link.origin_id, link.origin_slot]
          }),
        ]),
      )
    const expected = { first: [], second: [[pipe.id, 0]] }
    expect(sinks(subgraph)).toEqual(expected)

    // The saved workflow reloads with the same sinks.
    const reloaded = new LGraph()
    reloaded.configure(structuredClone(graph.serialize()))
    const [reloadedSubgraph] = reloaded.subgraphs.values()
    expect(sinks(reloadedSubgraph)).toEqual(expected)
    collector.destroy()
    doc.destroy()
    host.destroy()
  })
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#pullrequestreview-6530120501
// A replacement renames `first`, drops its link key and moves the existing
// `second` key onto the same join. The canvas does not take the rename, so
// the dropped record and the surviving key must resolve on its layout.
describe('LiveGraphApplier over a renamed output whose survivor key moves', () => {
  beforeEach(() => {
    LiteGraph.registerNodeType('Pipe', PipeNode)
  })

  function followerAtBase() {
    const live = liveSetup()
    const { graph, subgraph } = live
    const [firstId] = subgraph.outputs[0].linkIds
    const [secondId] = subgraph.outputs[1].linkIds
    const base = subgraph.asSerialisable()
    const host = mint(
      {
        nodes: [{ id: 10, type: subgraph.id }],
        links: [],
        definitions: { subgraphs: [base] },
      },
      { types: {} },
    )
    const doc = new Y.Doc()
    const collector = new DocChangeCollector(doc)
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(host))
    applier.applyChanges(doc, collector.take(), PEER, 'merge')
    expect(graph.subgraphs.get(subgraph.id)?.links.size).toBe(2)
    const dispose = () => {
      collector.destroy()
      doc.destroy()
      host.destroy()
    }
    return {
      ...live,
      firstId,
      secondId,
      base,
      host,
      doc,
      collector,
      applier,
      dispose,
    }
  }

  /** `base` with `first` renamed and its key dropped; `second`'s key moved onto it. */
  function renamedWithMovedSurvivor(
    base: ExportedSubgraph,
    firstId: number,
    secondId: number,
  ): ExportedSubgraph {
    return withoutFirstLink(base, firstId, (outputs, links) => {
      outputs[0].name = 'renamed'
      outputs[0].linkIds = [secondId]
      outputs[1].linkIds = []
      links[0].target_slot = 0
    })
  }

  const sinks = (g: Subgraph) =>
    g.outputs.map((output) =>
      output.linkIds.map((id) => {
        const link = g.links.get(id)
        return link && [link.origin_id, link.origin_slot]
      }),
    )

  it('keeps the cable the moved key now names and drops its old cable', () => {
    const f = followerAtBase()
    Y.applyUpdate(
      f.doc,
      replace(f.host, renamedWithMovedSurvivor(f.base, f.firstId, f.secondId)),
    )
    const changes = f.collector.take()
    expect(changes.interiorLinkAdds?.get(f.subgraph.id)).toBeUndefined()

    f.applier.applyChanges(f.doc, changes, PEER, 'merge')

    expect(f.subgraph.links.has(f.firstId)).toBe(true)
    expect(f.subgraph.links.has(f.secondId)).toBe(false)
    expect(sinks(f.subgraph)).toEqual([[[f.pipe.id, 0]], []])

    const reloaded = new LGraph()
    reloaded.configure(structuredClone(f.graph.serialize()))
    const [reloadedSubgraph] = reloaded.subgraphs.values()
    expect(sinks(reloadedSubgraph)).toEqual([[[f.pipe.id, 0]], []])
    f.dispose()
  })

  it('removes the kept cable when a later frame disconnects the moved key', () => {
    const f = followerAtBase()
    const renamed = renamedWithMovedSurvivor(f.base, f.firstId, f.secondId)
    Y.applyUpdate(f.doc, replace(f.host, renamed))
    f.applier.applyChanges(f.doc, f.collector.take(), PEER, 'merge')
    expect(f.subgraph.links.has(f.firstId)).toBe(true)

    Y.applyUpdate(f.doc, replace(f.host, withoutLinks(renamed)))
    f.applier.applyChanges(f.doc, f.collector.take(), PEER, 'merge')

    expect(f.subgraph.links.size).toBe(0)
    expect(sinks(f.subgraph)).toEqual([[], []])
    f.dispose()
  })

  it('still deletes the renamed output cable when no key moves onto it', () => {
    const f = followerAtBase()
    const renamedOnly = withoutFirstLink(f.base, f.firstId, (outputs) => {
      outputs[0].name = 'renamed'
    })
    Y.applyUpdate(f.doc, replace(f.host, renamedOnly))
    f.applier.applyChanges(f.doc, f.collector.take(), PEER, 'merge')

    expect(f.subgraph.links.has(f.firstId)).toBe(false)
    expect(sinks(f.subgraph)).toEqual([[], [[f.pipe.id, 0]]])
    f.dispose()
  })

  it('keeps the cable on the record-less numeric fallback', () => {
    const f = followerAtBase()
    Y.applyUpdate(
      f.doc,
      replace(f.host, renamedWithMovedSurvivor(f.base, f.firstId, f.secondId)),
    )
    const changes = f.collector.take()
    const recordless = {
      ...changes,
      interiorLinkDeletes: new Map([
        [f.subgraph.id, new Set([String(f.firstId)])],
      ]),
      interiorLinkDeleteRecords: new Map(),
    }

    f.applier.applyChanges(f.doc, recordless, PEER, 'merge')

    expect(f.subgraph.links.has(f.firstId)).toBe(true)
    f.dispose()
  })
})
