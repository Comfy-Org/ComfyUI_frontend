import { assert, describe, expect, it, vi } from 'vitest'

import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { SUBGRAPH_INPUT_ID } from '@/lib/litegraph/src/constants'
import type { LLink } from '@/lib/litegraph/src/LLink'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { Subgraph } from '@/lib/litegraph/src/litegraph'
import { createTestSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import type { LinkSegment } from '@comfyorg/graph-model/interfaces'
import type {
  ReadOnlyRect,
  Point2D as Point,
} from '@comfyorg/shared-frontend-utils/geometry'
import { LinkRenderType, TitleMode } from '@comfyorg/graph-model/globalEnums'
import { setLinkPolyline } from '@/renderer/core/canvas/linkPolylines'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { LinkId } from '@comfyorg/graph-model/linkId'

import {
  areSelectedLinksHidden,
  deleteSelectedLinks,
  getSelectedLinkDestinations,
  getSelectedLinkIds,
  getSelectedLinksAnchor,
  getSelectedSocket,
  hideSelectedLinks,
  selectLinkDestination,
  selectLinksInMarquee,
  selectSlotLinks,
  showSelectedLinks,
  toggleNodeLinks,
} from './linkSelection'
import { getVisibleRerouteLink } from './linkVisibility'

const ACROSS_BOTH_LINKS: ReadOnlyRect = [40, 0, 20, 40]

function createGraphWithLinks() {
  const graph = new LGraph()
  const source = createTestNode(graph, [], ['number'])
  const links = [0, 1].map(() => {
    const target = createTestNode(graph, ['number'])
    const link = source.connect(0, target, 0)
    if (!link) throw new Error('connect failed')
    return link
  })
  return { graph, links }
}

function drawPolyline(segment: LinkSegment, points: Point[]) {
  setLinkPolyline(segment, () => points)
}

function drawHorizontalLink(segment: LinkSegment, y: number) {
  drawPolyline(segment, [
    { x: 0, y },
    { x: 100, y },
  ])
}

function selectLinks(
  graph: LGraph,
  renderedPaths: Iterable<LinkSegment>,
  rect: ReadOnlyRect = ACROSS_BOTH_LINKS,
  anchorX = 60,
) {
  selectLinksInMarquee({ graph, renderedPaths }, rect, anchorX)
}

function hide(graph: LGraph, links: LLink[]) {
  for (const link of links)
    useLinkPresentationStore().patch(graphScopeOf(graph), link.id, {
      hidden: true,
    })
}

function createHost(graph: LGraph, events: string[] = []) {
  return {
    graph,
    emitBeforeChange: vi.fn(() => events.push('before')),
    emitAfterChange: vi.fn(() => events.push('after')),
    setDirty: vi.fn(),
  }
}

describe('link marquee selection', () => {
  it('selects the links drawn under the marquee', () => {
    const { graph, links } = createGraphWithLinks()
    drawHorizontalLink(links[0], 10)
    drawHorizontalLink(links[1], 20)

    selectLinks(graph, links)

    expect(getSelectedLinkIds(graph)).toEqual(links.map((link) => link.id))
  })

  it('selects the link behind a reroute segment drawn under the marquee', () => {
    const { graph, links } = createGraphWithLinks()
    const reroute = graph.createReroute([50, 10], links[0])
    if (!reroute) throw new Error('createReroute failed')
    drawHorizontalLink(reroute, 10)

    selectLinks(graph, [reroute])

    expect(getSelectedLinkIds(graph)).toEqual([links[0].id])
  })

  it.for([
    { name: 'the upper link at the release x', canvasX: 55, expected: 40 },
    { name: 'the sloped link where it is higher', canvasX: 10, expected: 10 },
  ])('anchors the menu above $name', ({ canvasX, expected }) => {
    const { graph, links } = createGraphWithLinks()
    drawHorizontalLink(links[0], 40)
    drawPolyline(links[1], [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ])

    selectLinks(graph, links, [0, 0, 100, 50], canvasX)

    expect(getSelectedLinksAnchor(graph)).toEqual({ x: canvasX, y: expected })
  })

  it('ignores links that were not drawn in the last frame', () => {
    const { graph, links } = createGraphWithLinks()
    drawHorizontalLink(links[0], 10)
    drawHorizontalLink(links[1], 20)

    selectLinks(graph, [links[1]])

    expect(getSelectedLinkIds(graph)).toEqual([links[1].id])
  })

  it.for([
    {
      name: 'hidden',
      act: (graph: LGraph, linkId: LinkId) =>
        useLinkPresentationStore().patch(graphScopeOf(graph), linkId, {
          hidden: true,
        }),
    },
    {
      name: 'removed',
      act: (graph: LGraph, linkId: LinkId) => graph.removeLink(linkId),
    },
    {
      name: 'replaced by a reload',
      act: (graph: LGraph) => graph.configure(graph.serialize()),
    },
  ])('drops a selected link once it is $name', ({ act }) => {
    const { graph, links } = createGraphWithLinks()
    drawHorizontalLink(links[0], 10)
    selectLinks(graph, [links[0]])

    act(graph, links[0].id)

    expect(getSelectedLinkIds(graph)).toEqual([])
  })

  it('skips hidden links', () => {
    const { graph, links } = createGraphWithLinks()
    drawHorizontalLink(links[0], 10)
    drawHorizontalLink(links[1], 20)
    useLinkPresentationStore().patch(graphScopeOf(graph), links[1].id, {
      hidden: true,
    })

    selectLinks(graph, links)

    expect(getSelectedLinkIds(graph)).toEqual([links[0].id])
  })

  it('hides every selected link in one change and clears the selection', () => {
    const { graph, links } = createGraphWithLinks()
    drawHorizontalLink(links[0], 10)
    drawHorizontalLink(links[1], 20)
    selectLinks(graph, links)
    const events: string[] = []

    expect(hideSelectedLinks(createHost(graph, events))).toBe(true)

    const presentation = useLinkPresentationStore()
    expect(
      links.map(
        (link) =>
          presentation.getPresentation(graphScopeOf(graph), link.id)?.hidden,
      ),
    ).toEqual([true, true])
    expect(events).toEqual(['before', 'after'])
    expect(getSelectedLinkIds(graph)).toEqual([])
  })

  it('deletes every selected link in one change and clears the selection', () => {
    const { graph, links } = createGraphWithLinks()
    drawHorizontalLink(links[0], 10)
    drawHorizontalLink(links[1], 20)
    selectLinks(graph, links)
    const events: string[] = []

    expect(deleteSelectedLinks(createHost(graph, events))).toBe(true)

    expect(links.map((link) => graph.getLink(link.id))).toEqual([
      undefined,
      undefined,
    ])
    expect(events).toEqual(['before', 'after'])
    expect(getSelectedLinkIds(graph)).toEqual([])
  })

  it('disconnects a deleted link from its subgraph output slot', () => {
    const subgraph = createTestSubgraph({
      outputs: [{ name: 'value', type: 'number' }],
    })
    const origin = createTestNode(subgraph, [], ['number'])
    const outputSlot = subgraph.outputNode.slots[0]
    const link = outputSlot.connect(origin.outputs[0], origin)
    if (!link) throw new Error('connect failed')
    drawHorizontalLink(link, 10)
    selectLinks(subgraph, [link])

    deleteSelectedLinks(createHost(subgraph))

    expect(subgraph.getLink(link.id)).toBeUndefined()
    expect(outputSlot.linkIds).toEqual([])
  })

  it('does nothing without a link selection', () => {
    const { graph } = createGraphWithLinks()
    const host = createHost(graph)

    expect(deleteSelectedLinks(host)).toBe(false)
    expect(hideSelectedLinks(host)).toBe(false)
    expect(host.emitBeforeChange).not.toHaveBeenCalled()
  })
})

describe('slot link selection', () => {
  function slotHost(
    graph: LGraph,
    links_render_mode: number = LinkRenderType.SPLINE_LINK,
  ) {
    return { graph, links_render_mode, deselectAll: vi.fn() }
  }

  function selectSourceOutput(graph: LGraph) {
    const host = slotHost(graph)
    const source = graph.nodes[0]
    return {
      host,
      selected: selectSlotLinks(host, source, 'output', 0, { x: 0, y: 0 }),
    }
  }

  it('selects every link of an output, hidden ones included', () => {
    const { graph, links } = createGraphWithLinks()
    hide(graph, [links[1]])

    const { host, selected } = selectSourceOutput(graph)

    expect(selected).toBe(true)
    expect(host.deselectAll).toHaveBeenCalledOnce()
    expect(getSelectedLinkIds(graph)).toEqual(links.map((link) => link.id))
  })

  it('anchors the toolbox at the slot when no selected link is drawn', () => {
    const { graph } = createGraphWithLinks()
    const host = slotHost(graph)

    selectSlotLinks(host, graph.nodes[0], 'output', 0, { x: 30, y: 40 })

    expect(getSelectedLinksAnchor(graph)).toEqual({ x: 30, y: 40 })
  })

  it('anchors the toolbox at the slot when every selected link is hidden', () => {
    const { graph, links } = createGraphWithLinks()
    for (const [index, link] of links.entries()) drawHorizontalLink(link, index)
    hide(graph, links)
    const host = slotHost(graph)

    selectSlotLinks(host, graph.nodes[0], 'output', 0, { x: 30, y: 40 })

    expect(getSelectedLinksAnchor(graph)).toEqual({ x: 30, y: 40 })
  })

  it('anchors a slot selection at the slot, ignoring drawn links', () => {
    const { graph, links } = createGraphWithLinks()
    drawHorizontalLink(links[0], 5)
    drawHorizontalLink(links[1], 50)
    hide(graph, [links[0]])
    const host = slotHost(graph)

    selectSlotLinks(host, graph.nodes[0], 'output', 0, { x: 30, y: 40 })

    expect(getSelectedLinksAnchor(graph)).toEqual({ x: 30, y: 40 })
  })

  it('selects the one link of an input', () => {
    const { graph, links } = createGraphWithLinks()
    const host = slotHost(graph)

    selectSlotLinks(host, graph.nodes[2], 'input', 0, { x: 0, y: 0 })

    expect(getSelectedLinkIds(graph)).toEqual([links[1].id])
  })

  it('ignores a node from another graph', () => {
    const { graph } = createGraphWithLinks()
    const other = createGraphWithLinks().graph
    const host = slotHost(other)

    expect(
      selectSlotLinks(host, graph.nodes[0], 'output', 0, { x: 0, y: 0 }),
    ).toBe(false)
    expect(host.deselectAll).not.toHaveBeenCalled()
  })

  it('selects a slot without links, anchored at the slot', () => {
    const graph = new LGraph()
    const node = createTestNode(graph, [], ['number'])
    const host = slotHost(graph)

    expect(selectSlotLinks(host, node, 'output', 0, { x: 30, y: 40 })).toBe(
      true,
    )
    expect(getSelectedLinkIds(graph)).toEqual([])
    expect(getSelectedSocket(graph)).toMatchObject({
      node,
      slot: 0,
      direction: 'output',
    })
    expect(getSelectedLinksAnchor(graph)).toEqual({ x: 30, y: 40 })
  })

  it('does nothing while links are hidden on the whole canvas', () => {
    const { graph } = createGraphWithLinks()
    const host = slotHost(graph, LinkRenderType.HIDDEN_LINK)

    expect(
      selectSlotLinks(host, graph.nodes[0], 'output', 0, { x: 0, y: 0 }),
    ).toBe(false)
    expect(host.deselectAll).not.toHaveBeenCalled()
    expect(getSelectedLinkIds(graph)).toEqual([])
  })

  it.for([
    { name: 'none hidden', hidden: [], expected: false },
    { name: 'some hidden', hidden: [0], expected: false },
    { name: 'all hidden', hidden: [0, 1], expected: true },
  ])(
    'reports hidden only when all are hidden: $name',
    ({ hidden, expected }) => {
      const { graph, links } = createGraphWithLinks()
      hide(
        graph,
        hidden.map((index) => links[index]),
      )
      selectSourceOutput(graph)

      expect(areSelectedLinksHidden(graph)).toBe(expected)
    },
  )

  it('hiding a partly hidden selection hides the rest', () => {
    const { graph, links } = createGraphWithLinks()
    hide(graph, [links[0]])
    selectSourceOutput(graph)

    hideSelectedLinks(createHost(graph))

    const presentation = useLinkPresentationStore()
    expect(
      links.map(
        (link) =>
          presentation.getPresentation(graphScopeOf(graph), link.id)?.hidden,
      ),
    ).toEqual([true, true])
  })

  it.for([
    {
      name: 'Show with every link visible',
      hidden: [],
      act: showSelectedLinks,
    },
    {
      name: 'Hide with every link hidden',
      hidden: [0, 1],
      act: hideSelectedLinks,
    },
  ])('$name changes nothing and keeps the selection', ({ hidden, act }) => {
    const { graph, links } = createGraphWithLinks()
    hide(
      graph,
      hidden.map((index) => links[index]),
    )
    selectSourceOutput(graph)
    const events: string[] = []

    expect(act(createHost(graph, events))).toBe(false)

    expect(events).toEqual([])
    expect(getSelectedLinkIds(graph)).toEqual(links.map((link) => link.id))
  })

  it('shows every selected link in one change and clears the selection', () => {
    const { graph, links } = createGraphWithLinks()
    hide(graph, links)
    selectSourceOutput(graph)
    const events: string[] = []

    expect(showSelectedLinks(createHost(graph, events))).toBe(true)

    expect(areSelectedLinksHidden(graph)).toBe(false)
    expect(
      links.map((link) =>
        useLinkPresentationStore().getPresentation(
          graphScopeOf(graph),
          link.id,
        ),
      ),
    ).toEqual([undefined, undefined])
    expect(events).toEqual(['before', 'after'])
    expect(getSelectedLinkIds(graph)).toEqual([])
  })
})

describe('going to the other end of a socket', () => {
  function place(node: LGraphNode, x: number, y: number): LGraphNode {
    node.pos = [x, y]
    node.updateArea()
    return node
  }

  function connect(source: LGraphNode, target: LGraphNode, slot = 0): LLink {
    const link = source.connect(0, target, slot)
    assert.exists(link)
    return link
  }

  function createFanOut(
    positions: [x: number, y: number][] = [
      [400, 600],
      [400, 100],
      [400, 350],
    ],
  ) {
    const graph = new LGraph()
    const source = place(createTestNode(graph, [], ['number']), 0, 300)
    const targets = positions.map(([x, y]) =>
      place(createTestNode(graph, ['number']), x, y),
    )
    const links = targets.map((target) => connect(source, target))
    return { graph, source, targets, links }
  }

  function clickSocket(
    graph: LGraph,
    node: LGraphNode,
    type: 'input' | 'output',
  ) {
    const host = {
      graph,
      links_render_mode: LinkRenderType.SPLINE_LINK,
      deselectAll: vi.fn(),
    }
    selectSlotLinks(host, node, type, 0, { x: 0, y: 0 })
  }

  function destinationIds(graph: LGraph) {
    return getSelectedLinkDestinations(graph).map(({ node }) => node.id)
  }

  it('leads from an input socket to its source output', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['number', 'number'])
    const target = createTestNode(graph, ['number'])
    const link = source.connect(1, target, 0)
    assert.exists(link)
    clickSocket(graph, target, 'input')

    expect(destinationIds(graph)).toEqual([source.id])
    const [x, y] = source.getOutputPos(1)

    expect(selectLinkDestination(graph, source.id)).toEqual({
      socket: { x, y },
      bounds: source.boundingRect,
    })
    expect(getSelectedLinkIds(graph)).toEqual([link.id])
  })

  it('frames a node where it is now, before the canvas repaints', () => {
    const { graph, source, targets } = createFanOut()
    clickSocket(graph, targets[1], 'input')
    source.pos = [4000, 3000]

    const arrival = selectLinkDestination(graph, source.id)
    assert.exists(arrival)

    expect(arrival.bounds[0]).toBe(4000)
  })

  it.for<{
    name: string
    positions: [x: number, y: number][]
    order: number[]
  }>([
    {
      name: 'top to bottom',
      positions: [
        [400, 600],
        [400, 100],
        [400, 350],
      ],
      order: [1, 2, 0],
    },
    {
      name: 'left to right at one height',
      positions: [
        [700, 200],
        [300, 200],
      ],
      order: [1, 0],
    },
  ])(
    'lists the nodes an output socket leads to $name',
    ({ positions, order }) => {
      const { graph, source, targets } = createFanOut(positions)

      clickSocket(graph, source, 'output')

      expect(destinationIds(graph)).toEqual(order.map((i) => targets[i].id))
    },
  )

  it('orders a node and the subgraph outputs by their drawn tops as they move', () => {
    const subgraph = createTestSubgraph({
      outputs: [{ name: 'value', type: 'number' }],
    })
    const source = createTestNode(subgraph, [], ['number'])
    const target = createTestNode(subgraph, ['number'])
    connect(source, target)
    const output = subgraph.outputNode
    output.slots[0].connect(source.outputs[0], source)
    output.pos = [400, 90]
    place(target, 400, 110)
    clickSocket(subgraph, source, 'output')

    expect(destinationIds(subgraph)).toEqual([target.id, output.id])

    target.pos = [400, 130]

    expect(destinationIds(subgraph)).toEqual([output.id, target.id])
  })

  it.for([
    { titleMode: TitleMode.TRANSPARENT_TITLE, nodeFirst: true },
    { titleMode: TitleMode.NO_TITLE, nodeFirst: false },
  ])(
    'orders a node drawn with title mode $titleMode by the top it draws',
    ({ titleMode, nodeFirst }) => {
      const subgraph = createTestSubgraph({
        outputs: [{ name: 'value', type: 'number' }],
      })
      const source = createTestNode(subgraph, [], ['number'])
      class TitleModeNode extends LGraphNode {
        static title_mode = titleMode
      }
      const target = new TitleModeNode('target')
      target.addInput('input_0', 'number')
      subgraph.add(target)
      connect(source, target)
      const output = subgraph.outputNode
      output.slots[0].connect(source.outputs[0], source)
      output.pos = [400, 90]
      place(target, 400, 110)
      clickSocket(subgraph, source, 'output')

      expect(destinationIds(subgraph)).toEqual(
        nodeFirst ? [target.id, output.id] : [output.id, target.id],
      )
    },
  )

  it('selects the link of the input it lands on, anchored there', () => {
    const { graph, source, targets, links } = createFanOut()
    clickSocket(graph, source, 'output')

    selectLinkDestination(graph, targets[2].id)

    const [x, y] = targets[2].getInputPos(0)
    expect(getSelectedLinkIds(graph)).toEqual([links[2].id])
    expect(getSelectedLinksAnchor(graph)).toEqual({ x, y })
  })

  it('leads back to the output and on to another linked node', () => {
    const { graph, source, targets, links } = createFanOut()
    clickSocket(graph, source, 'output')
    selectLinkDestination(graph, targets[2].id)

    selectLinkDestination(graph, source.id)

    const [x, y] = source.getOutputPos(0)
    expect(getSelectedLinkIds(graph)).toEqual(links.map(({ id }) => id))
    expect(getSelectedLinksAnchor(graph)).toEqual({ x, y })
    expect(selectLinkDestination(graph, targets[0].id)).toBeDefined()
  })

  it('lands on the node behind a reroute', () => {
    const { graph, source, targets, links } = createFanOut()
    graph.createReroute([200, 300], links[0])

    clickSocket(graph, targets[0], 'input')

    expect(destinationIds(graph)).toEqual([source.id])
  })

  it('follows a hidden link and leaves it hidden', () => {
    const { graph, source, targets, links } = createFanOut()
    const presentation = useLinkPresentationStore()
    presentation.patch(graphScopeOf(graph), links[0].id, { hidden: true })
    clickSocket(graph, source, 'output')

    expect(selectLinkDestination(graph, targets[0].id)).toBeDefined()

    expect(getSelectedLinkIds(graph)).toEqual([links[0].id])
    expect(
      presentation.getPresentation(graphScopeOf(graph), links[0].id)?.hidden,
    ).toBe(true)
  })

  it('offers no destination for a marquee selection', () => {
    const { graph, links } = createGraphWithLinks()
    drawHorizontalLink(links[0], 10)
    drawHorizontalLink(links[1], 20)
    selectLinks(graph, links)

    expect(getSelectedLinkDestinations(graph)).toEqual([])
    expect(selectLinkDestination(graph, graph.nodes[1].id)).toBeUndefined()
    expect(getSelectedLinkIds(graph)).toEqual(links.map((link) => link.id))
  })

  it('goes nowhere for a node that is not at the other end', () => {
    const { graph, source, targets } = createFanOut()
    clickSocket(graph, targets[0], 'input')

    expect(selectLinkDestination(graph, targets[1].id)).toBeUndefined()
    expect(destinationIds(graph)).toEqual([source.id])
  })

  it('rejects a destination disconnected after projection', () => {
    const { graph, source, targets, links } = createFanOut()
    clickSocket(graph, source, 'output')
    expect(destinationIds(graph)).toContain(targets[0].id)
    const anchor = getSelectedLinksAnchor(graph)
    graph.removeLink(links[0].id)

    expect(selectLinkDestination(graph, targets[0].id)).toBeUndefined()
    expect(getSelectedLinkIds(graph)).toEqual([links[1].id, links[2].id])
    expect(getSelectedLinksAnchor(graph)).toEqual(anchor)
  })

  it('offers one destination and lands on its lowest reached input', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['number'])
    const target = createTestNode(graph, ['number', 'number'])
    connect(source, target, 1)
    const lowest = connect(source, target, 0)
    clickSocket(graph, source, 'output')

    expect(
      getSelectedLinkDestinations(graph).map(({ node, slot }) => [
        node.id,
        slot,
      ]),
    ).toEqual([[target.id, 0]])

    selectLinkDestination(graph, target.id)

    const [x, y] = target.getInputPos(0)
    expect(getSelectedLinkIds(graph)).toEqual([lowest.id])
    expect(getSelectedLinksAnchor(graph)).toEqual({ x, y })
  })

  it.for([
    { name: 'past the subgraph inputs', originSlot: 5 },
    { name: 'at a negative subgraph slot', originSlot: -1 },
  ])('offers no jump for a link that points $name', ({ originSlot }) => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'value', type: 'number' }],
    })
    const target = createTestNode(subgraph, ['number'])
    const link = subgraph.inputNode.slots[0].connect(target.inputs[0], target)
    assert.exists(link)
    link.origin_slot = originSlot
    clickSocket(subgraph, target, 'input')

    expect(destinationIds(subgraph)).toEqual([])
    expect(selectLinkDestination(subgraph, SUBGRAPH_INPUT_ID)).toBeUndefined()
  })

  it('offers no jump to the side a subgraph input node does not have', () => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'value', type: 'number' }],
    })
    const source = createTestNode(subgraph, [], ['number'])
    const target = createTestNode(subgraph, ['number'])
    const link = connect(source, target)
    link.target_id = SUBGRAPH_INPUT_ID
    clickSocket(subgraph, source, 'output')

    expect(destinationIds(subgraph)).toEqual([])
  })

  it.for([
    {
      name: 'past the inputs of a node',
      retarget: (link: LLink) => {
        link.target_slot = 3
      },
    },
    {
      name: 'into a node with no inputs',
      retarget: (link: LLink, graph: LGraph) => {
        link.target_id = createTestNode(graph).id
      },
    },
  ])('offers no jump for a link that points $name', ({ retarget }) => {
    const { graph, source, targets, links } = createFanOut()
    retarget(links[0], graph)
    clickSocket(graph, source, 'output')

    expect(destinationIds(graph)).toEqual([targets[1].id, targets[2].id])
    expect(selectLinkDestination(graph, targets[0].id)).toBeUndefined()
  })

  it('lands on the valid input when another link to the node is malformed', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['number'])
    const target = createTestNode(graph, ['number', 'number'])
    const valid = connect(source, target, 1)
    connect(source, target, 0).target_slot = -1
    clickSocket(graph, source, 'output')

    expect(selectLinkDestination(graph, target.id)).toBeDefined()

    const [x, y] = target.getInputPos(1)
    expect(getSelectedLinkIds(graph)).toEqual([valid.id])
    expect(getSelectedLinksAnchor(graph)).toEqual({ x, y })
  })

  it('leads from a node inside a subgraph to the subgraph inputs and back', () => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'value', type: 'number' }],
    })
    const target = createTestNode(subgraph, ['number'])
    subgraph.inputNode.slots[0].connect(target.inputs[0], target)
    clickSocket(subgraph, target, 'input')

    expect(
      getSelectedLinkDestinations(subgraph).map(({ kind }) => kind),
    ).toEqual(['subgraphInputs'])
    const arrival = selectLinkDestination(subgraph, SUBGRAPH_INPUT_ID)
    assert.exists(arrival)

    expect([...arrival.bounds]).toEqual([...subgraph.inputNode.boundingRect])
    expect(destinationIds(subgraph)).toEqual([target.id])
  })

  it('leads from a node inside a subgraph to the subgraph outputs and back', () => {
    const subgraph = createTestSubgraph({
      outputs: [{ name: 'value', type: 'number' }],
    })
    const source = createTestNode(subgraph, [], ['number'])
    const output = subgraph.outputNode
    output.slots[0].connect(source.outputs[0], source)
    clickSocket(subgraph, source, 'output')

    expect(
      getSelectedLinkDestinations(subgraph).map(({ kind }) => kind),
    ).toEqual(['subgraphOutputs'])
    expect(selectLinkDestination(subgraph, output.id)).toBeDefined()

    const [x, y] = output.slots[0].pos
    expect(getSelectedLinksAnchor(subgraph)).toEqual({ x, y })
    expect(destinationIds(subgraph)).toEqual([source.id])
    expect(selectLinkDestination(subgraph, source.id)).toBeDefined()
    expect(destinationIds(subgraph)).toEqual([output.id])
  })
})

describe('node link toggle', () => {
  function isHidden(graph: LGraph, link: LLink) {
    return (
      useLinkPresentationStore().getPresentation(graphScopeOf(graph), link.id)
        ?.hidden === true
    )
  }

  function toggleHost(
    graph: LGraph,
    events: string[] = [],
    links_render_mode: number = LinkRenderType.SPLINE_LINK,
  ) {
    return { ...createHost(graph, events), links_render_mode }
  }

  function connect(origin: LGraphNode, target: LGraphNode): LLink {
    const link = origin.connect(0, target, 0)
    if (!link) throw new Error('connect failed')
    return link
  }

  it('hides every link on a node in one change while any is showing', () => {
    const { graph, links } = createGraphWithLinks()
    hide(graph, [links[1]])
    const events: string[] = []

    expect(toggleNodeLinks(toggleHost(graph, events), [graph.nodes[0]])).toBe(
      true,
    )

    expect(links.map((link) => isHidden(graph, link))).toEqual([true, true])
    expect(events).toEqual(['before', 'after'])
  })

  it('shows every link on a node in one change once all are hidden', () => {
    const { graph, links } = createGraphWithLinks()
    hide(graph, links)
    const events: string[] = []

    expect(toggleNodeLinks(toggleHost(graph, events), [graph.nodes[0]])).toBe(
      true,
    )

    expect(links.map((link) => isHidden(graph, link))).toEqual([false, false])
    expect(events).toEqual(['before', 'after'])
  })

  it('hides the links of every selected node, including a link between two of them', () => {
    const graph = new LGraph()
    const first = createTestNode(graph, [], ['number'])
    const second = createTestNode(graph, ['number'], ['number'])
    const downstream = createTestNode(graph, ['number'])
    const between = connect(first, second)
    const leaving = connect(second, downstream)
    const unrelated = connect(
      createTestNode(graph, [], ['number']),
      createTestNode(graph, ['number']),
    )

    toggleNodeLinks(toggleHost(graph), [first, second])

    expect(
      [between, leaving, unrelated].map((link) => isHidden(graph, link)),
    ).toEqual([true, true, false])
  })

  it('hides a link through a reroute along its whole length', () => {
    const { graph, links } = createGraphWithLinks()
    const reroute = graph.createReroute([50, 10], links[0])
    if (!reroute) throw new Error('createReroute failed')

    toggleNodeLinks(toggleHost(graph), [graph.nodes[1]])

    expect(isHidden(graph, links[0])).toBe(true)
    expect(getVisibleRerouteLink(graph, reroute)).toBeUndefined()
  })

  it.for<{
    name: string
    wire: (subgraph: Subgraph) => { node: LGraphNode; link: LLink }
  }>([
    {
      name: 'from a subgraph input',
      wire: (subgraph) => {
        const node = createTestNode(subgraph, ['number'])
        const link = subgraph.inputNode.slots[0].connect(node.inputs[0], node)
        if (!link) throw new Error('connect failed')
        return { node, link }
      },
    },
    {
      name: 'to a subgraph output',
      wire: (subgraph) => {
        const node = createTestNode(subgraph, [], ['number'])
        const link = subgraph.outputNode.slots[0].connect(node.outputs[0], node)
        if (!link) throw new Error('connect failed')
        return { node, link }
      },
    },
  ])('hides the link $name in the open subgraph', ({ wire }) => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'value', type: 'number' }],
      outputs: [{ name: 'value', type: 'number' }],
    })
    const { node, link } = wire(subgraph)

    toggleNodeLinks(toggleHost(subgraph), [node])

    expect(isHidden(subgraph, link)).toBe(true)
  })

  it('changes nothing while links are hidden on the whole canvas', () => {
    const { graph, links } = createGraphWithLinks()
    const events: string[] = []
    const host = toggleHost(graph, events, LinkRenderType.HIDDEN_LINK)

    expect(toggleNodeLinks(host, [graph.nodes[0]])).toBe(false)

    expect(links.map((link) => isHidden(graph, link))).toEqual([false, false])
    expect(events).toEqual([])
  })

  it.for<{ name: string; nodes: (graph: LGraph) => LGraphNode[] }>([
    { name: 'no node is selected', nodes: () => [] },
    {
      name: 'the selected node has no links',
      nodes: (graph) => [createTestNode(graph, ['number'])],
    },
  ])('changes nothing when $name', ({ nodes }) => {
    const { graph, links } = createGraphWithLinks()
    const events: string[] = []

    expect(toggleNodeLinks(toggleHost(graph, events), nodes(graph))).toBe(false)

    expect(links.map((link) => isHidden(graph, link))).toEqual([false, false])
    expect(events).toEqual([])
  })
})
