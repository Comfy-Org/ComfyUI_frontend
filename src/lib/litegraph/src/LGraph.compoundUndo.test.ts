import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'
import type { ISerialisedGraph } from '@comfyorg/graph-model/serialisation'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import type { LLink } from '@/lib/litegraph/src/litegraph'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { createUuidv4 } from '@/utils/uuid'

const NODE_TYPE = 'test/compound-undo'

class CompoundNode extends LGraphNode {
  static override title = 'CompoundUndoNode'

  constructor() {
    super('CompoundUndoNode')
    this.serialize_widgets = true
    this.addInput('in', 'NUMBER')
    this.addOutput('out', 'NUMBER')
    this.addWidget('number', 'steps', 20, () => {}, {})
    this.addWidget('text', 'prompt', 'default prompt', () => {}, {})
  }
}

interface CompoundGraph {
  graph: LGraph
  sourceId: NodeId
  middleId: NodeId
  sinkId: NodeId
  inboundLinkId: LinkId
  outboundLinkId: LinkId
  rerouteId: RerouteId
}

const MIDDLE_POS: [number, number] = [321, 654]
const MIDDLE_SIZE: [number, number] = [270, 130]
const REROUTE_POS: [number, number] = [180, 240]
const STEPS_VALUE = 37
const PROMPT_VALUE = 'a very specific prompt'

function addNode(graph: LGraph, pos: [number, number]): LGraphNode {
  const node = LiteGraph.createNode(NODE_TYPE)!
  node.pos = pos
  graph.add(node)
  return node
}

function buildCompoundGraph(): CompoundGraph {
  const graph = new LGraph()
  graph.id = createUuidv4()

  const source = addNode(graph, [0, 0])
  const middle = addNode(graph, [...MIDDLE_POS])
  const sink = addNode(graph, [800, 0])

  middle.size = [...MIDDLE_SIZE]

  const inbound = source.connect(0, middle, 0)!
  const outbound = middle.connect(0, sink, 0)!

  const reroute = graph.createReroute([...REROUTE_POS], inbound)!

  middle.widgets![0].value = STEPS_VALUE
  middle.widgets![1].value = PROMPT_VALUE

  return {
    graph,
    sourceId: source.id,
    middleId: middle.id,
    sinkId: sink.id,
    inboundLinkId: inbound.id,
    outboundLinkId: outbound.id,
    rerouteId: reroute.id,
  }
}

function captureLikeChangeTracker(graph: LGraph): ISerialisedGraph {
  return JSON.parse(JSON.stringify(graph.serialize())) as ISerialisedGraph
}

function restoreLikeChangeTrackerUndo(
  graph: LGraph,
  state: ISerialisedGraph,
): void {
  graph.configure(JSON.parse(JSON.stringify(state)) as ISerialisedGraph)
}

function endpoints(link: LLink | undefined) {
  if (!link) return undefined
  return {
    origin_id: link.origin_id,
    origin_slot: link.origin_slot,
    target_id: link.target_id,
    target_slot: link.target_slot,
  }
}

function linkInto(
  graph: LGraph,
  targetId: NodeId,
  targetSlot: number,
): LLink | undefined {
  return [...graph.links.values()].find(
    (link) => link.target_id === targetId && link.target_slot === targetSlot,
  )
}

function serializedReroutes(state: ISerialisedGraph) {
  return state.extra?.reroutes ?? []
}

describe('compound undo', () => {
  beforeEach(() => {
    LiteGraph.registerNodeType(NODE_TYPE, CompoundNode)
    vi.spyOn(LiteGraph, 'isValidConnection').mockReturnValue(true)
  })

  describe('removing a node that links, reroutes, widgets and geometry all depend on', () => {
    test('the edit tears every concern down in one transaction', () => {
      const { graph, middleId, inboundLinkId, outboundLinkId, rerouteId } =
        buildCompoundGraph()

      expect(graph.nodes.length).toBe(3)
      expect(graph.links.size).toBe(2)
      expect(graph.reroutes.size).toBe(1)

      graph.remove(graph.getNodeById(middleId)!)

      expect(graph.getNodeById(middleId)).toBeFalsy()
      expect(graph.links.get(inboundLinkId)).toBeUndefined()
      expect(graph.links.get(outboundLinkId)).toBeUndefined()

      const orphan = graph.reroutes.get(rerouteId)!
      expect(orphan).toBeDefined()
      expect([...orphan.linkIds]).toEqual([])
      expect([...orphan.floatingLinkIds].length).toBe(1)
      expect(
        graph.floatingLinks.has([...orphan.floatingLinkIds][0]),
        'the kept reroute holds a registered floating link, not a dangling id',
      ).toBe(true)
      expect(graph.floatingLinks.size).toBe(1)
    })

    test('undo restores the node with its own id, position and size', () => {
      const { graph, middleId } = buildCompoundGraph()
      const undoState = captureLikeChangeTracker(graph)

      graph.remove(graph.getNodeById(middleId)!)
      restoreLikeChangeTrackerUndo(graph, undoState)

      const restored = graph.getNodeById(middleId)
      expect(restored).toBeDefined()
      expect(restored!.type).toBe(NODE_TYPE)
      expect([...restored!.pos]).toEqual(MIDDLE_POS)
      expect([...restored!.size]).toEqual(MIDDLE_SIZE)
      expect(graph.nodes.length).toBe(3)
    })

    test('undo reconnects both links to the same slots on the same nodes', () => {
      const { graph, sourceId, middleId, sinkId } = buildCompoundGraph()
      const undoState = captureLikeChangeTracker(graph)

      graph.remove(graph.getNodeById(middleId)!)
      restoreLikeChangeTrackerUndo(graph, undoState)

      expect(endpoints(linkInto(graph, middleId, 0))).toEqual({
        origin_id: sourceId,
        origin_slot: 0,
        target_id: middleId,
        target_slot: 0,
      })
      expect(endpoints(linkInto(graph, sinkId, 0))).toEqual({
        origin_id: middleId,
        origin_slot: 0,
        target_id: sinkId,
        target_slot: 0,
      })
      expect(graph.links.size).toBe(2)
      expect(graph.floatingLinks.size).toBe(0)

      const middle = graph.getNodeById(middleId)!
      expect(
        middle.inputs[0].link,
        'node input bookkeeping agrees with the link table',
      ).toBe(linkInto(graph, middleId, 0)!.id)
      expect(
        middle.outputs[0].links,
        'node output bookkeeping agrees with the link table',
      ).toEqual([linkInto(graph, sinkId, 0)!.id])
    })

    test('undo puts the reroute back on the inbound link, not merely back in the graph', () => {
      const { graph, middleId, rerouteId } = buildCompoundGraph()
      const undoState = captureLikeChangeTracker(graph)

      graph.remove(graph.getNodeById(middleId)!)
      restoreLikeChangeTrackerUndo(graph, undoState)

      const reroute = graph.reroutes.get(rerouteId)
      expect(reroute).toBeDefined()
      expect([...reroute!.pos]).toEqual(REROUTE_POS)
      expect(reroute!.parentId).toBeUndefined()

      const inbound = linkInto(graph, middleId, 0)!
      expect([...reroute!.linkIds]).toEqual([inbound.id])
      expect(inbound.parentId).toBe(rerouteId)
      expect(reroute!.floating).toBeUndefined()
      expect([...reroute!.floatingLinkIds]).toEqual([])
      expect(graph.reroutes.size).toBe(1)
    })

    test('undo restores widget values, matched by widget name', () => {
      const { graph, middleId } = buildCompoundGraph()
      const undoState = captureLikeChangeTracker(graph)

      graph.remove(graph.getNodeById(middleId)!)
      restoreLikeChangeTrackerUndo(graph, undoState)

      const widgets = graph.getNodeById(middleId)!.widgets!
      expect(
        Object.fromEntries(
          widgets.map((widget) => [widget.name, widget.value]),
        ),
      ).toEqual({ steps: STEPS_VALUE, prompt: PROMPT_VALUE })
    })

    test('undo produces a serialisation deeply equal to the pre-edit one', () => {
      const { graph, middleId } = buildCompoundGraph()
      const undoState = captureLikeChangeTracker(graph)

      graph.remove(graph.getNodeById(middleId)!)
      restoreLikeChangeTrackerUndo(graph, undoState)

      expect(
        captureLikeChangeTracker(graph),
        'compared structurally because extra key order is not stable',
      ).toEqual(undoState)
    })
  })

  describe('redo of the removal', () => {
    test('redo reapplies the removal: node, links and slot references all go', () => {
      const { graph, middleId, sinkId } = buildCompoundGraph()
      const undoState = captureLikeChangeTracker(graph)

      graph.remove(graph.getNodeById(middleId)!)
      const redoState = captureLikeChangeTracker(graph)

      restoreLikeChangeTrackerUndo(graph, undoState)
      expect(graph.getNodeById(middleId)).toBeDefined()

      restoreLikeChangeTrackerUndo(graph, redoState)

      expect(graph.getNodeById(middleId)).toBeFalsy()
      expect(graph.nodes.length).toBe(2)
      expect(linkInto(graph, middleId, 0)).toBeUndefined()
      expect(linkInto(graph, sinkId, 0)).toBeUndefined()
      expect(graph.links.size).toBe(0)
      expect(
        graph.floatingLinks.size,
        'the reroute chain floating link round-trips through the redo snapshot',
      ).toBe(1)
      expect(graph.getNodeById(sinkId)!.inputs[0].link).toBeNull()
    })

    test('redo preserves the floating reroute that the in-memory removal kept', () => {
      const { graph, middleId, rerouteId } = buildCompoundGraph()

      graph.remove(graph.getNodeById(middleId)!)
      const redoState = captureLikeChangeTracker(graph)

      expect(
        serializedReroutes(redoState).map((reroute) => reroute.id),
      ).toEqual([rerouteId])

      restoreLikeChangeTrackerUndo(graph, redoState)

      expect(graph.reroutes.size).toBe(1)
      expect(
        serializedReroutes(captureLikeChangeTracker(graph)).map(
          (reroute) => reroute.id,
        ),
      ).toEqual([rerouteId])
    })

    test('a redone state is stable under a further redo of itself', () => {
      const { graph, middleId } = buildCompoundGraph()

      graph.remove(graph.getNodeById(middleId)!)
      restoreLikeChangeTrackerUndo(graph, captureLikeChangeTracker(graph))

      const settled = captureLikeChangeTracker(graph)
      restoreLikeChangeTrackerUndo(graph, settled)
      expect(captureLikeChangeTracker(graph)).toEqual(settled)
    })

    test('undo after redo returns to the restored state, not a third state', () => {
      const { graph, middleId } = buildCompoundGraph()
      const undoState = captureLikeChangeTracker(graph)

      graph.remove(graph.getNodeById(middleId)!)
      const redoState = captureLikeChangeTracker(graph)

      restoreLikeChangeTrackerUndo(graph, undoState)
      restoreLikeChangeTrackerUndo(graph, redoState)
      restoreLikeChangeTrackerUndo(graph, undoState)

      const reroute = [...graph.reroutes.values()][0]
      const inbound = linkInto(graph, middleId, 0)!
      expect(graph.getNodeById(middleId)!.widgets![0].value).toBe(STEPS_VALUE)
      expect(inbound.parentId).toBe(reroute.id)
      expect([...reroute.linkIds]).toEqual([inbound.id])
      expect(captureLikeChangeTracker(graph)).toEqual(undoState)
    })
  })

  describe('replacing a node, reusing its id so undo cannot spot the edit by a missing id', () => {
    function replaceMiddle(graph: LGraph, middleId: NodeId): LGraphNode {
      graph.remove(graph.getNodeById(middleId)!)

      const replacement = LiteGraph.createNode(NODE_TYPE)!
      replacement.id = middleId
      replacement.pos = [10, 10]
      graph.add(replacement)
      replacement.widgets![0].value = 1
      replacement.widgets![1].value = 'replacement prompt'
      return replacement
    }

    test('undo restores the original widget values and geometry over the replacement', () => {
      const { graph, middleId } = buildCompoundGraph()
      const undoState = captureLikeChangeTracker(graph)

      const replacement = replaceMiddle(graph, middleId)
      expect(replacement.widgets![0].value).toBe(1)

      restoreLikeChangeTrackerUndo(graph, undoState)

      const restored = graph.getNodeById(middleId)!
      expect(restored.widgets![0].value).toBe(STEPS_VALUE)
      expect(restored.widgets![1].value).toBe(PROMPT_VALUE)
      expect([...restored.pos]).toEqual(MIDDLE_POS)
      expect([...restored.size]).toEqual(MIDDLE_SIZE)
    })

    test('undo rewires links and the reroute around a replaced node', () => {
      const { graph, sourceId, middleId, sinkId, rerouteId } =
        buildCompoundGraph()
      const undoState = captureLikeChangeTracker(graph)

      replaceMiddle(graph, middleId)
      expect(
        linkInto(graph, middleId, 0),
        'a replacement reusing the id does not re-adopt the old inbound link',
      ).toBeUndefined()
      expect(
        linkInto(graph, sinkId, 0),
        'a replacement reusing the id does not re-adopt the old outbound link',
      ).toBeUndefined()

      restoreLikeChangeTrackerUndo(graph, undoState)

      const inbound = linkInto(graph, middleId, 0)!
      expect(endpoints(inbound)).toEqual({
        origin_id: sourceId,
        origin_slot: 0,
        target_id: middleId,
        target_slot: 0,
      })
      expect(endpoints(linkInto(graph, sinkId, 0))).toEqual({
        origin_id: middleId,
        origin_slot: 0,
        target_id: sinkId,
        target_slot: 0,
      })

      const reroute = graph.reroutes.get(rerouteId)!
      expect([...reroute.linkIds]).toEqual([inbound.id])
      expect(inbound.parentId).toBe(rerouteId)
      expect(reroute.floating).toBeUndefined()
    })

    test('undo of a replacement produces a serialisation deeply equal to the pre-edit one', () => {
      const { graph, middleId } = buildCompoundGraph()
      const undoState = captureLikeChangeTracker(graph)

      replaceMiddle(graph, middleId)
      restoreLikeChangeTrackerUndo(graph, undoState)

      expect(captureLikeChangeTracker(graph)).toEqual(undoState)
    })
  })
})
