import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'

import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'
import { NodeInputSlot } from '@/lib/litegraph/src/node/NodeInputSlot'
import { LLink } from '@/lib/litegraph/src/LLink'
import { LinkConnector } from '@/lib/litegraph/src/canvas/LinkConnector'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { UNASSIGNED_NODE_ID } from '@comfyorg/graph-model/nodeId'
import { fromPartial } from '@total-typescript/shoehorn'
import { createTestSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { stubCanvasGetContext } from '@/utils/__tests__/canvasTestUtils'
import { graphToPrompt } from '@/utils/executionUtil'

import { createComfyApi } from '@/platform/nodeApi/v4/comfyApi'
import type {
  ConnectionChangeEvent,
  DefRegistry,
  NodeCreatedEvent,
  NodeDefBuilder,
  PackHandle
} from '@/platform/nodeApi/v4/types'
import { hostNodeDef, registerHostType } from './__fixtures__/hostNodeTypes'
import { registerTestPack } from '@/platform/nodeApi/v4/__tests__/testPack'

vi.mock(import('@/services/litegraphService'))

const TYPE = 'Pack/HostPath'

function canvasShowing(graph: LGraph): LGraphCanvas {
  stubCanvasGetContext()
  const element = document.createElement('canvas')
  element.width = 800
  element.height = 600
  element.getBoundingClientRect = vi
    .fn()
    .mockReturnValue({ left: 0, top: 0, width: 800, height: 600 })
  return new LGraphCanvas(element, graph, {
    skip_render: true,
    skip_events: true
  })
}

function pointerAt(
  clientX: number,
  clientY: number,
  type = 'pointermove',
  timeStamp = 0
): PointerEvent {
  const event = new PointerEvent(type, {
    clientX,
    clientY,
    isPrimary: true,
    button: 0,
    buttons: type === 'pointerdown' ? 1 : 0
  })
  Object.defineProperty(event, 'timeStamp', { value: timeStamp })
  return event
}

describe('node hooks on the host paths', () => {
  let graph: LGraph
  let defs: DefRegistry

  let packId: PackHandle

  beforeEach(() => {
    graph = new LGraph()
    const api = createComfyApi({ getGraph: () => graph })
    packId = registerTestPack(api)
    defs = api.comfy.defs
    registerHostType(api.host.nodeTypeHooks, hostNodeDef(TYPE))
  })

  function extend(apply: (builder: NodeDefBuilder) => void) {
    const stop = defs.extend(packId, TYPE, apply)
    onTestFinished(stop)
    return stop
  }

  function created(): LGraphNode {
    const node = LiteGraph.createNode(TYPE)
    assert(node)
    return node
  }

  function lifecycle() {
    const order: unknown[] = []
    extend((builder) => {
      builder.onCreated((_, event: NodeCreatedEvent) => order.push(event))
      builder.onConfigured((_, data) => order.push(`configured ${data.title}`))
    })
    return order
  }

  it('hears a pasted node join, not restored, and then its saved state', () => {
    const order = lifecycle()
    const copied = created()
    copied.title = 'Copied'

    canvasShowing(graph)._deserializeItems({ nodes: [copied.serialize()] }, {})

    expect(order).toEqual([
      { restored: false, loading: false },
      'configured Copied'
    ])
  })

  it('hears a duplicated node join, not restored, and then its saved state', () => {
    const original = created()
    original.title = 'Original'
    graph.add(original)
    const previousCanvas = LGraphCanvas.active_canvas
    onTestFinished(() => {
      LGraphCanvas.active_canvas = previousCanvas
    })
    LGraphCanvas.active_canvas = canvasShowing(graph)
    const order = lifecycle()

    LGraphCanvas.cloneNodes([original])

    expect(order).toEqual([
      { restored: false, loading: false },
      'configured Original'
    ])
  })

  describe('links restored with saved state', () => {
    function savedWithOneLinkedAndOneUnlinkedInput() {
      const saved = new LGraph()
      const source = new LGraphNode('Source')
      source.addOutput('out', '*')
      saved.add(source)
      const target = created()
      target.addInput('linked', '*')
      target.addInput('unlinked', '*')
      saved.add(target)
      source.connect(0, target, 0)
      return saved.serialize()
    }

    it('reports the linked input of a loading node, and not the unlinked one', () => {
      const events: ConnectionChangeEvent[] = []
      extend((builder) =>
        builder.onConnectionsChanged((_, event) => events.push(event))
      )

      graph.configure(savedWithOneLinkedAndOneUnlinkedInput())

      expect(
        new Set(events.map(({ name, connected }) => `${name} ${connected}`))
      ).toEqual(new Set(['linked true']))
    })
  })

  describe('the canvas pointer', () => {
    it('hears the pointer enter a node and leave it', () => {
      const hovering: boolean[] = []
      extend((builder) => builder.onHover((_, isOver) => hovering.push(isOver)))
      const node = created()
      node.pos = [100, 100]
      node.size = [200, 100]
      graph.add(node)
      node.updateArea()
      const canvas = canvasShowing(graph)
      canvas.visible_nodes = [node]

      canvas.processMouseMove(pointerAt(150, 150))
      canvas.processMouseMove(pointerAt(900, 500))

      expect(hovering).toEqual([true, false])
    })

    it('hears a double click on a node', () => {
      const onDoubleClick = vi.fn()
      extend((builder) => builder.onDoubleClick(onDoubleClick))
      const node = created()
      node.pos = [100, 100]
      node.size = [200, 100]
      graph.add(node)
      node.updateArea()
      const canvas = canvasShowing(graph)
      canvas.visible_nodes = [node]

      canvas.processMouseDown(pointerAt(150, 150, 'pointerdown', 10))
      canvas.processMouseUp(pointerAt(150, 150, 'pointerup', 20))
      canvas.processMouseDown(pointerAt(150, 150, 'pointerdown', 100))
      canvas.processMouseUp(pointerAt(150, 150, 'pointerup', 110))

      expect(onDoubleClick).toHaveBeenCalledOnce()
    })
  })

  describe('a node inside a subgraph', () => {
    it('names its own input when the link from the subgraph input changes', () => {
      const events: ConnectionChangeEvent[] = []
      extend((builder) =>
        builder.onConnectionsChanged((_, event) => events.push(event))
      )
      const subgraph = createTestSubgraph({
        rootGraph: graph,
        inputs: [{ name: 'subgraph_side', type: '*' }]
      })
      graph.subgraphs.set(subgraph.id, subgraph)
      const node = created()
      node.addInput('node_side', '*')
      subgraph.add(node)

      subgraph.inputs[0].connect(node.inputs[0], node)
      node.disconnectInput(0)

      expect(events.map(({ name, connected }) => [name, connected])).toEqual([
        ['node_side', true],
        ['node_side', false]
      ])
    })

    it('gives no peer for a link to the subgraph input or output, which is no node', () => {
      const events: ConnectionChangeEvent[] = []
      extend((builder) =>
        builder.onConnectionsChanged((_, event) => events.push(event))
      )
      const subgraph = createTestSubgraph({
        rootGraph: graph,
        inputs: [{ name: 'in', type: '*' }],
        outputs: [{ name: 'out', type: '*' }]
      })
      graph.subgraphs.set(subgraph.id, subgraph)
      const node = created()
      node.addInput('node_in', '*')
      node.addOutput('node_out', '*')
      subgraph.add(node)

      subgraph.inputs[0].connect(node.inputs[0], node)
      subgraph.outputs[0].connect(node.outputs[0], node)

      expect(
        events.map(({ side, peerNodeId, peerIndex }) => [
          side,
          peerNodeId,
          peerIndex
        ])
      ).toEqual([
        ['input', undefined, undefined],
        ['output', undefined, undefined]
      ])
    })
  })

  describe('a node inside a subgraph, at the edges', () => {
    function subgraphWith(slots: {
      inputs?: { name: string; type: string }[]
      outputs?: { name: string; type: string }[]
    }) {
      const subgraph = createTestSubgraph({ rootGraph: graph, ...slots })
      graph.subgraphs.set(subgraph.id, subgraph)
      return subgraph
    }

    function heard() {
      const events: ConnectionChangeEvent[] = []
      extend((builder) =>
        builder.onConnectionsChanged((_, event) => events.push(event))
      )
      return events
    }

    it('names its own output when the link to the subgraph output is removed', () => {
      const events = heard()
      const subgraph = subgraphWith({
        outputs: [{ name: 'subgraph_side', type: '*' }]
      })
      const node = created()
      node.addOutput('node_side', '*')
      subgraph.add(node)
      subgraph.outputs[0].connect(node.outputs[0], node)

      subgraph.outputs[0].disconnect()

      expect(
        events.map(({ side, name, connected }) => [side, name, connected])
      ).toEqual([
        ['output', 'node_side', true],
        ['output', 'node_side', false]
      ])
    })

    it('names the subgraph input when the only input it fed is removed', () => {
      const events = heard()
      const subgraph = subgraphWith({
        inputs: [{ name: 'subgraph_side', type: '*' }]
      })
      const node = created()
      node.addInput('node_side', '*')
      subgraph.add(node)
      subgraph.inputs[0].connect(node.inputs[0], node)

      node.removeInput(0)

      expect(events.at(-1)).toMatchObject({
        name: 'subgraph_side',
        connected: false
      })
    })
  })

  describe('canConnect on the canvas', () => {
    function placed(node: LGraphNode, x: number): LGraphNode {
      node.pos = [x, 100]
      node.size = [160, 80]
      graph.add(node)
      node.updateArea()
      return node
    }

    function target(x: number): LGraphNode {
      const node = new LGraphNode('Target')
      node.addInput('model', 'MODEL')
      return placed(node, x)
    }

    function refusing(refusedId: () => string) {
      const asked: string[] = []
      extend((builder) =>
        builder.canConnect((_, candidate) => {
          asked.push(`${candidate.peerNodeId}:${candidate.peerIndex}`)
          return candidate.peerNodeId !== refusedId()
        })
      )
      return asked
    }

    function dragAt(clientX: number, clientY: number): PointerEvent {
      return new PointerEvent('pointermove', {
        clientX,
        clientY,
        isPrimary: true,
        buttons: 1
      })
    }

    function slotDraws(canvas: LGraphCanvas, node: LGraphNode) {
      const ctx = canvas.ctx
      assert(ctx)
      const draws: { highlight: boolean | undefined; alpha: number }[] = []
      const draw = vi
        .spyOn(NodeInputSlot.prototype, 'draw')
        .mockImplementation(function (this: NodeInputSlot, _, options) {
          draws.push({ highlight: options.highlight, alpha: ctx.globalAlpha })
        })
      canvas.drawNode(node, ctx)
      draw.mockRestore()
      return draws
    }

    it('shows a refused input as no target while a link is dragged, asks each slot once, and does not link it on the drop', () => {
      let refusedId = ''
      const asked = refusing(() => refusedId)
      const source = created()
      source.addOutput('model', 'MODEL')
      placed(source, 0)
      const refused = target(300)
      const allowed = target(600)
      refusedId = String(refused.id)
      const canvas = canvasShowing(graph)
      canvas.visible_nodes = [source, refused, allowed]
      const [fromX, fromY] = source.getOutputPos(0)
      const over = (node: LGraphNode) => node.getInputPos(0)

      canvas.processMouseDown(pointerAt(fromX, fromY, 'pointerdown', 10))
      for (const node of [refused, allowed, refused, allowed]) {
        canvas.processMouseMove(dragAt(...over(node)))
        canvas.processMouseMove(dragAt(over(node)[0] + 40, over(node)[1]))
      }
      canvas.processMouseMove(dragAt(...over(refused)))
      const highlightedOverRefused = canvas._highlight_input
      const refusedDraws = slotDraws(canvas, refused)
      const allowedDraws = slotDraws(canvas, allowed)
      canvas.processMouseUp(pointerAt(...over(refused), 'pointerup', 200))

      expect(highlightedOverRefused).toBeUndefined()
      expect(refusedDraws).toEqual([{ highlight: false, alpha: 0.4 }])
      expect(allowedDraws).toEqual([{ highlight: false, alpha: 1 }])
      expect(refused.isInputConnected(0)).toBe(false)
      expect(graph.links.size).toBe(0)
      expect(asked).toEqual(
        expect.arrayContaining([`${refused.id}:0`, `${allowed.id}:0`])
      )
      expect(asked).toHaveLength(2)
    })

    it('links a dragged link dropped on an input the hooks allow', () => {
      const asked = refusing(() => 'none')
      const source = created()
      source.addOutput('model', 'MODEL')
      placed(source, 0)
      const allowed = target(300)
      const canvas = canvasShowing(graph)
      canvas.visible_nodes = [source, allowed]
      const [fromX, fromY] = source.getOutputPos(0)
      const [toX, toY] = allowed.getInputPos(0)

      canvas.processMouseDown(pointerAt(fromX, fromY, 'pointerdown', 10))
      canvas.processMouseMove(dragAt(toX, toY))
      expect(canvas._highlight_input).toBe(allowed.inputs[0])
      canvas.processMouseUp(pointerAt(toX, toY, 'pointerup', 200))

      expect(allowed.isInputConnected(0)).toBe(true)
      expect(asked).toEqual([`${allowed.id}:0`])
    })

    it('skips a refused input when it picks one by type, as a drop on the node does', () => {
      let refusedName = ''
      extend((builder) =>
        builder.canConnect(
          (node, candidate) =>
            node.inputs.at(candidate.index)?.name !== refusedName
        )
      )
      const source = new LGraphNode('Source')
      source.addOutput('model', 'MODEL')
      graph.add(source)
      const node = created()
      node.addInput('first', 'MODEL')
      node.addInput('second', 'MODEL')
      graph.add(node)
      refusedName = 'first'

      const link = source.connectByType(0, node, 'MODEL')

      expect(link?.target_slot).toBe(1)
    })

    it.for([
      { io: 'input', side: 'inputs', drag: 'dragNewFromInput' },
      { io: 'output', side: 'outputs', drag: 'dragNewFromOutput' }
    ] as const)(
      "shows a subgraph's own $io as no target for a slot whose node refuses it, as the link it would make is refused",
      ({ io, side, drag }) => {
        extend((builder) =>
          builder.canConnect(
            (node, candidate) =>
              candidate.peerNodeId !== undefined ||
              node.getTitle() !== 'Refusing'
          )
        )
        const subgraph = createTestSubgraph({
          rootGraph: graph,
          inputs: [{ name: 'in', type: 'STRING' }],
          outputs: [{ name: 'out', type: 'STRING' }]
        })
        graph.subgraphs.set(subgraph.id, subgraph)
        const [refusing, allowing] = ['Refusing', 'Allowing'].map((title) => {
          const node = created()
          node.title = title
          if (side === 'inputs') node.addInput('text', 'STRING')
          else node.addOutput('text', 'STRING')
          subgraph.add(node)
          return node
        })
        const ioSlot = io === 'input' ? subgraph.inputs[0] : subgraph.outputs[0]
        const shown = (node: LGraphNode) => {
          const connector = new LinkConnector(() => {})
          if (drag === 'dragNewFromInput')
            connector.dragNewFromInput(subgraph, node, node.inputs[0])
          else connector.dragNewFromOutput(subgraph, node, node.outputs[0])
          const target = ioSlot.isValidTarget(node[side][0])
          connector.reset()
          return target
        }
        const linked = (node: LGraphNode) =>
          io === 'input'
            ? subgraph.inputs[0].connect(node.inputs[0], node)
            : subgraph.outputs[0].connect(node.outputs[0], node)

        expect([shown(refusing), shown(allowing)]).toEqual([false, true])
        expect(linked(refusing)).toBeUndefined()
        expect(linked(allowing)).toBeDefined()
      }
    )

    it('is not asked when a floating link moves its slot end: it still links no two slots', () => {
      const ask = vi.fn(() => false)
      extend((builder) => builder.canConnect(ask))
      const from = new LGraphNode('From')
      from.addInput('in', 'INT')
      graph.add(from)
      const to = created()
      to.addInput('in', 'INT')
      graph.add(to)
      const reroute = graph.setReroute({ pos: [0, 0], linkIds: [] })
      assert(reroute)
      const floating = new LLink(
        toLinkId(-1),
        'INT',
        UNASSIGNED_NODE_ID,
        -1,
        from.id,
        0
      )
      floating.parentId = reroute.id
      graph.addFloatingLink(floating)
      const connector = new LinkConnector(() => {})

      connector.moveInputLink(graph, from, from.inputs[0])
      connector.connectToNode(to, fromPartial<CanvasPointerEvent>({}))
      connector.reset()

      expect(ask).not.toHaveBeenCalled()
      expect(floating).toMatchObject({
        origin_id: UNASSIGNED_NODE_ID,
        target_id: to.id,
        target_slot: 0
      })
      expect(graph.links.size).toBe(0)
    })

    it('is not asked for the links a paste or a load restores', () => {
      const saved = new LGraph()
      const from = created()
      from.addOutput('out', '*')
      saved.add(from)
      const to = created()
      to.addInput('in', '*')
      saved.add(to)
      from.connect(0, to, 0)
      const data = saved.serialize()
      const ask = vi.fn(() => false)
      extend((builder) => builder.canConnect(ask))

      graph.configure(data)
      canvasShowing(graph)._deserializeItems(
        {
          nodes: data.nodes,
          links: [...saved.links.values()].map((link) => link.asSerialisable())
        },
        {}
      )

      expect(ask).not.toHaveBeenCalled()
      expect(graph.links.size).toBe(2)
    })
  })

  describe('a defined type in the prompt', () => {
    it('leaves a defined node out of the prompt, as frontend is the only way a pack defines a type', async () => {
      onTestFinished(defs.define(packId, { type: 'Pack/Frontend' }))
      const node = LiteGraph.createNode('Pack/Frontend')
      assert(node)
      graph.add(node)
      const backend = new LGraphNode('Backend')
      backend.comfyClass = 'Backend'
      graph.add(backend)

      const { output } = await graphToPrompt(graph)

      expect(Object.values(output).map((entry) => entry.class_type)).toEqual([
        'Backend'
      ])
    })
  })
})
