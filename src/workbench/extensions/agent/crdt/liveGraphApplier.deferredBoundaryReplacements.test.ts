// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5062429270
// Two definition replacements reach the collector before the canvas takes
// them. Each dropped boundary record carries a slot index from its own
// snapshot, so it must be read against that snapshot's slot names.
import { mint } from '@comfyorg/comfy-multi-player'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ExportedSubgraph } from '@comfyorg/graph-model/serialisation'
import { beforeEach, describe, expect, it } from 'vitest'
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
    // The moved key is rebuilt; its join already holds the kept cable.
    expect(changes.interiorLinkAdds?.get(f.subgraph.id)).toEqual(
      new Set([String(f.secondId)]),
    )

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

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#pullrequestreview-6543113473
// A replacement can move a surviving key, reorder and rename outputs, or build
// a host wire over a local pass-through. Each case must leave the canvas
// holding exactly the cables the document holds.
describe('LiveGraphApplier over boundary output replacements', () => {
  beforeEach(() => {
    LiteGraph.registerNodeType('Pipe', PipeNode)
  })

  type SerializedLink = {
    id: number
    origin_id: number | string
    origin_slot: number
    target_id: number | string
    target_slot: number
  }
  type SerializedOutput = { id: string; name: string; linkIds?: number[] }

  function follower(
    outputs: string[],
    wire: (subgraph: Subgraph, pipe: LGraphNode, other: LGraphNode) => void,
  ) {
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
    for (const name of outputs) subgraph.addOutput(name, 'INT')
    wire(subgraph, pipe, other)
    const base = subgraph.asSerialisable()
    const host = mint(
      {
        nodes: [{ id: 10, type: subgraph.id }],
        links: [],
        definitions: { subgraphs: [base] },
      },
      { types: {} },
    )
    let doc = new Y.Doc()
    let collector = new DocChangeCollector(doc)
    let applier = new LiveGraphApplier({ getGraph: () => graph })
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(host))
    applier.applyChanges(doc, collector.take(), PEER, 'merge')
    const queue = (reshape: (next: ExportedSubgraph) => void) => {
      const next = structuredClone(base)
      reshape(next)
      Y.applyUpdate(doc, replace(host, next))
    }
    const apply = (reshape: (next: ExportedSubgraph) => void) => {
      queue(reshape)
      return applier.applyChanges(doc, collector.take(), PEER, 'merge')
    }
    const dispose = () => {
      collector.destroy()
      doc.destroy()
      host.destroy()
    }
    function reload() {
      const reopened = new LGraph()
      reopened.configure({ ...structuredClone(graph.serialize()), nodes: [] })
      reopened.add(
        createTestSubgraphNode(reopened.subgraphs.get(subgraph.id)!, {
          id: 10,
        }),
      )
      collector.destroy()
      doc.destroy()
      doc = new Y.Doc()
      collector = new DocChangeCollector(doc)
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(host))
      applier = new LiveGraphApplier({ getGraph: () => reopened })
      applier.applyChanges(doc, collector.take(), PEER, 'merge')
      return reopened.subgraphs.get(subgraph.id)!
    }
    return {
      graph,
      subgraph,
      pipe,
      other,
      base,
      apply,
      queue,
      reload,
      absence: () => applier.absenceFrom(doc),
      dispose,
    }
  }

  const linksOf = (next: ExportedSubgraph) =>
    (next.links ?? []) as unknown as SerializedLink[]
  const outputsOf = (next: ExportedSubgraph) =>
    (next.outputs ?? []) as unknown as SerializedOutput[]
  const linkInto = (next: ExportedSubgraph, slot: number) =>
    linksOf(next).find((link) => link.target_slot === slot)!

  /** Each live output by name, with the origin node and slot of every cable. */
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

  function expectSinksAfterReload(
    graph: LGraph,
    expected: ReturnType<typeof sinks>,
  ) {
    const reloaded = new LGraph()
    reloaded.configure(structuredClone(graph.serialize()))
    const [reloadedSubgraph] = reloaded.subgraphs.values()
    expect(sinks(reloadedSubgraph)).toEqual(expected)
  }

  it('rebuilds a moved survivor key onto a renamed output fed by another node', () => {
    const f = follower(['first', 'second'], (subgraph, pipe, other) => {
      subgraph.outputs[0].connect(other.outputs[0], other)
      subgraph.outputs[1].connect(pipe.outputs[0], pipe)
    })
    f.apply((next) => {
      const dropped = linkInto(next, 0)
      const moved = linkInto(next, 1)
      next.links = linksOf(next).filter(
        (link) => link !== dropped,
      ) as unknown as ExportedSubgraph['links']
      moved.target_slot = 0
      const outputs = outputsOf(next)
      outputs[0].name = 'renamed'
      outputs[0].linkIds = [moved.id]
      outputs[1].linkIds = []
    })

    const expected = { first: [[f.pipe.id, 0]], second: [] }
    expect(sinks(f.subgraph)).toEqual(expected)
    expectSinksAfterReload(f.graph, expected)
    f.dispose()
  })

  it('rebuilds a survivor key moved onto an unconnected output', () => {
    const f = follower(['first', 'second'], (subgraph, pipe) => {
      subgraph.outputs[1].connect(pipe.outputs[0], pipe)
    })
    f.apply((next) => {
      const moved = linkInto(next, 1)
      moved.target_slot = 0
      const outputs = outputsOf(next)
      outputs[0].linkIds = [moved.id]
      outputs[1].linkIds = []
    })

    const expected = { first: [[f.pipe.id, 0]], second: [] }
    expect(sinks(f.subgraph)).toEqual(expected)
    expectSinksAfterReload(f.graph, expected)
    f.dispose()
  })

  it('rebuilds a retained key whose source node changes', () => {
    const f = follower(['first'], (subgraph, pipe) => {
      subgraph.outputs[0].connect(pipe.outputs[0], pipe)
    })
    f.apply((next) => {
      linkInto(next, 0).origin_id = Number(f.other.id)
    })

    const expected = { first: [[f.other.id, 0]] }
    expect(sinks(f.subgraph)).toEqual(expected)
    expectSinksAfterReload(f.graph, expected)
    f.dispose()
  })

  it.for(['inputs', 'outputs'] as const)(
    'disconnects recreated %s after a later rename',
    (side) => {
      const f = follower(['first'], (subgraph, pipe) => {
        if (side === 'inputs') {
          subgraph.addInput('first', 'INT')
          subgraph.inputs[0].connect(pipe.inputs[0], pipe)
        } else subgraph.outputs[0].connect(pipe.outputs[0], pipe)
      })
      const id = crypto.randomUUID()
      function frame(name: string, connected: boolean) {
        f.apply((next) => {
          const slot = next[side]![0]
          Object.assign(slot, { id, name })
          if (!connected) {
            Object.assign(slot, { linkIds: [] })
            linksOf(next).splice(0)
          }
        })
      }
      frame('first', false)
      expect(f.subgraph.links.size).toBe(0)
      frame('first', true)
      expect(f.subgraph.links.size).toBe(1)
      frame('renamed', true)
      expect(f.subgraph.links.size).toBe(1)
      frame('renamed', false)
      expect(f.subgraph.links.size).toBe(0)
      f.dispose()
    },
  )

  it.for([
    ['inputs', 'rename'],
    ['inputs', 'wildcard'],
    ['outputs', 'wildcard'],
  ] as const)(
    'disconnects continuously wired %s after %s',
    ([side, change]) => {
      const f = follower(['first'], (subgraph, pipe) => {
        if (side === 'inputs') {
          subgraph.addInput('first', 'INT')
          subgraph.inputs[0].connect(pipe.inputs[0], pipe)
        } else subgraph.outputs[0].connect(pipe.outputs[0], pipe)
      })
      const id = crypto.randomUUID()
      function frame(name: string, connected: boolean) {
        f.apply((next) => {
          const slot = next[side]![0]
          Object.assign(slot, {
            id,
            ...(change === 'rename'
              ? { name }
              : { type: name === 'first' ? 'INT' : '*' }),
          })
          if (!connected) {
            Object.assign(slot, { linkIds: [] })
            linksOf(next).splice(0)
          }
        })
      }
      frame('first', true)
      expect(f.subgraph.links.size).toBe(1)
      frame('renamed', true)
      expect(f.subgraph.links.size).toBe(1)
      frame('renamed', false)
      expect(f.subgraph.links.size).toBe(0)
      f.dispose()
    },
  )

  it.for(['inputs', 'outputs'] as const)(
    'pairs recreated %s across reload and widening',
    (side) => {
      const f = follower(['first'], (subgraph, pipe) => {
        if (side === 'inputs') {
          subgraph.addInput('first', 'INT')
          subgraph.inputs[0].connect(pipe.inputs[0], pipe)
        } else subgraph.outputs[0].connect(pipe.outputs[0], pipe)
      })
      const id = crypto.randomUUID()
      f.apply((next) => Object.assign(next[side]![0], { id }))
      const reopened = f.reload()
      expect(reopened.links.size).toBe(1)
      f.apply((next) => Object.assign(next[side]![0], { id, type: '*' }))
      expect(f.absence()).toBe('none')
      f.apply((next) => {
        Object.assign(next[side]![0], { id, type: '*', linkIds: [] })
        linksOf(next).splice(0)
      })
      expect(reopened.links.size).toBe(0)
      f.dispose()
    },
  )

  it('retains a cable recreated and renamed in one batch', () => {
    const f = follower(['first'], (g, p) =>
      g.outputs[0].connect(p.outputs[0], p),
    )
    const id = crypto.randomUUID()
    f.queue((next) => Object.assign(outputsOf(next)[0], { id }))
    f.apply((next) => Object.assign(outputsOf(next)[0], { id, name: 'new' }))
    expect(f.subgraph.links.size).toBe(1)
    f.dispose()
  })

  it('does not transfer a remembered input to a refused second branch', () => {
    const f = follower([], (g, p) => {
      g.addInput('first', 'INT')
      g.inputs[0].connect(p.inputs[0], p)
    })
    const id = crypto.randomUUID()
    f.apply((next) => Object.assign(next.inputs![0], { id }))
    const rename = (next: ExportedSubgraph) =>
      Object.assign(next.inputs![0], { id, name: 'new' })
    f.apply(rename)
    f.apply((next) => {
      rename(next)
      const links = linksOf(next)
      links.push({ ...links[0], id: 99, target_id: f.other.id })
      Object.assign(next.inputs![0], { linkIds: [links[0].id, 99] })
    })
    expect(f.subgraph.links.size).toBe(1)
    f.subgraph.inputs[0].connect(f.other.inputs[0], f.other)
    f.apply(rename)
    expect(f.subgraph.links.size).toBe(2)
    expect(f.reload().links.size).toBe(2)
    f.dispose()
  })

  it('keeps a local cable when a peer drops a refused reconnect', () => {
    const f = follower(['first'], (subgraph, pipe) => {
      subgraph.outputs[0].connect(pipe.outputs[0], pipe)
    })
    const id = crypto.randomUUID()
    function frame(name: string, connected: boolean) {
      f.apply((next) => {
        Object.assign(outputsOf(next)[0], { id, name })
        if (!connected) {
          outputsOf(next)[0].linkIds = []
          linksOf(next).splice(0)
        }
      })
    }
    frame('first', true)
    frame('first', false)
    frame('renamed', true)
    expect(f.subgraph.links.size).toBe(0)
    f.subgraph.outputs[0].connect(f.pipe.outputs[0], f.pipe)
    frame('renamed', false)
    expect(sinks(f.subgraph)).toEqual({ first: [[f.pipe.id, 0]] })
    f.dispose()
  })

  it('keeps a local cable after refusing a differently typed replacement', () => {
    const f = follower(['first'], (subgraph, pipe) => {
      subgraph.outputs[0].connect(pipe.outputs[0], pipe)
    })
    const id = crypto.randomUUID()
    function frame(connected: boolean) {
      f.apply((next) => {
        Object.assign(outputsOf(next)[0], { id, type: 'STRING' })
        if (!connected) {
          outputsOf(next)[0].linkIds = []
          linksOf(next).splice(0)
        }
      })
    }
    frame(false)
    frame(true)
    expect(f.subgraph.links.size).toBe(0)
    f.subgraph.outputs[0].connect(f.pipe.outputs[0], f.pipe)
    frame(false)
    expect(sinks(f.subgraph)).toEqual({ first: [[f.pipe.id, 0]] })
    f.dispose()
  })

  it('disconnects a cable added through a recreated same-name output', () => {
    const f = follower(['first'], (subgraph, pipe) => {
      subgraph.outputs[0].connect(pipe.outputs[0], pipe)
    })
    const id = crypto.randomUUID()
    const disconnect = (next: ExportedSubgraph) => {
      outputsOf(next)[0].id = id
      outputsOf(next)[0].linkIds = []
      linksOf(next).splice(0)
    }
    f.apply(disconnect)
    expect(sinks(f.subgraph)).toEqual({ first: [] })
    f.apply((next) => {
      outputsOf(next)[0].id = id
    })
    expect(sinks(f.subgraph)).toEqual({ first: [[f.pipe.id, 0]] })
    f.apply(disconnect)
    expect(sinks(f.subgraph)).toEqual({ first: [] })
    expectSinksAfterReload(f.graph, { first: [] })
    f.dispose()
  })

  it('drops the old cable when a new output takes its index', () => {
    const f = follower(['first'], (subgraph, pipe) => {
      subgraph.outputs[0].connect(pipe.outputs[0], pipe)
    })
    f.apply((next) => {
      const [first] = outputsOf(next)
      const link = linkInto(next, 0)
      link.id = 40
      outputsOf(next).unshift({
        ...first,
        id: crypto.randomUUID(),
        name: 'new',
        linkIds: [40],
      })
      first.name = 'renamed'
      first.linkIds = []
    })

    expect(sinks(f.subgraph)).toEqual({ first: [] })
    expectSinksAfterReload(f.graph, { first: [] })
    f.dispose()
  })

  it('settles a frame that deletes a cable and adds an unavailable output', () => {
    const f = follower(['first'], (subgraph, pipe) => {
      subgraph.outputs[0].connect(pipe.outputs[0], pipe)
    })
    const result = f.apply((next) => {
      const [first] = outputsOf(next)
      first.linkIds = []
      const link = linkInto(next, 0)
      link.id = 40
      link.target_slot = 1
      outputsOf(next).push({
        ...first,
        id: crypto.randomUUID(),
        name: 'new',
        linkIds: [40],
      })
    })

    expect(sinks(f.subgraph)).toEqual({ first: [] })
    expect(result.failureCount).toBe(0)
    f.dispose()
  })

  it('matches outputs by id when one is removed and the next renamed', () => {
    const f = follower(['first', 'second', 'third'], (subgraph, pipe) => {
      for (const output of subgraph.outputs)
        output.connect(pipe.outputs[0], pipe)
    })
    f.apply((next) => {
      const third = linkInto(next, 2)
      next.links = [third] as unknown as ExportedSubgraph['links']
      third.target_slot = 0
      const [, second, rest] = outputsOf(next)
      second.name = 'fresh'
      second.linkIds = [third.id]
      rest.linkIds = []
      next.outputs = [second, rest] as unknown as ExportedSubgraph['outputs']
    })

    const expected = { first: [], second: [[f.pipe.id, 0]], third: [] }
    expect(sinks(f.subgraph)).toEqual(expected)
    expectSinksAfterReload(f.graph, expected)
    f.dispose()
  })

  it('keeps both cables when two outputs are renamed and swapped', () => {
    const f = follower(['first', 'second'], (subgraph, pipe, other) => {
      subgraph.outputs[0].connect(pipe.outputs[0], pipe)
      subgraph.outputs[1].connect(other.outputs[0], other)
    })
    f.apply((next) => {
      const intoFirst = linkInto(next, 0)
      const intoSecond = linkInto(next, 1)
      intoFirst.target_slot = 1
      intoSecond.target_slot = 0
      const [first, second] = outputsOf(next)
      first.name = 'a'
      second.name = 'b'
      next.outputs = [second, first] as unknown as ExportedSubgraph['outputs']
    })

    const expected = { first: [[f.pipe.id, 0]], second: [[f.other.id, 0]] }
    expect(sinks(f.subgraph)).toEqual(expected)
    expectSinksAfterReload(f.graph, expected)
    f.dispose()
  })

  it('clears a local pass-through a host output wire displaces', () => {
    const f = follower(['out'], () => {})
    f.subgraph.addInput('in', 'INT')
    const input = f.subgraph.inputs[0]
    const output = f.subgraph.outputs[0]
    const passThrough = new LLink(
      toLinkId(32),
      'INT',
      SUBGRAPH_INPUT_ID,
      0,
      SUBGRAPH_OUTPUT_ID,
      0,
    )
    f.subgraph._addLink(passThrough)
    input.linkIds.push(passThrough.id)
    output.linkIds.push(passThrough.id)

    f.apply((next) => {
      next.links = [
        {
          id: 40,
          type: 'INT',
          origin_id: Number(f.pipe.id),
          origin_slot: 0,
          target_id: SUBGRAPH_OUTPUT_ID,
          target_slot: 0,
        },
      ]
      outputsOf(next)[0].linkIds = [40]
    })

    expect(f.subgraph.links.has(passThrough.id)).toBe(false)
    expect(sinks(f.subgraph)).toEqual({ out: [[f.pipe.id, 0]] })
    expect(input.linkIds).toEqual([])
    expect(f.subgraph.asSerialisable().inputs?.[0].linkIds ?? []).toEqual([])
    f.dispose()
  })
})
