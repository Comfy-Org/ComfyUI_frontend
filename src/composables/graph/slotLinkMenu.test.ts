import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { IFoundSlot } from '@comfyorg/graph-model/slots'
import { useLinkPresentationStore } from '@comfyorg/graph-state/linkPresentationStore'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas,
} from '@comfyorg/litegraph/__fixtures__/canvasTestUtils'
import { createTestLink } from '@comfyorg/litegraph/__fixtures__/litegraphTestUtils'
import { setSlotMenuSource } from '@comfyorg/litegraph/canvas/slotMenuSource'
import type {
  CanvasPointerEvent,
  LGraphCanvas,
} from '@comfyorg/litegraph/litegraph'
import { LGraph, LGraphNode, LiteGraph } from '@comfyorg/litegraph/litegraph'
import type { LLink } from '@comfyorg/litegraph/LLink'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, describe, expect, it, vi } from 'vitest'

import { getSlotLinkCanvasMenu } from '@/composables/graph/slotLinkMenu'

function createLinkedNodes(graph: LGraph): LLink {
  const source = new LGraphNode('Source')
  source.addOutput('out', 'MODEL')
  graph.add(source)
  const target = new LGraphNode('Target')
  target.addInput('in', 'MODEL')
  graph.add(target)
  return createTestLink(graph, source, 0, target, 0)
}

function createFixture() {
  const graph = new LGraph()
  const canvas = createTestCanvas(
    graph,
    createMockCanvasRenderingContext2D({
      lineWidth: 3,
      isPointInStroke: vi.fn().mockReturnValue(false),
      measureText: vi.fn().mockReturnValue({ width: 50 }),
      getTransform: vi
        .fn()
        .mockReturnValue({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    }),
  )
  const link = createLinkedNodes(graph)
  return { graph, canvas, link }
}

const event = fromPartial<CanvasPointerEvent>({ canvasX: 10, canvasY: 20 })

describe('slot link menu on the classic canvas', () => {
  function createFanOut() {
    const { graph, canvas, link } = createFixture()
    const source = graph.getNodeById(link.origin_id)
    const target = graph.getNodeById(link.target_id)
    assert.exists(source)
    assert.exists(target)
    const otherTarget = new LGraphNode('Other target')
    otherTarget.addInput('in', 'MODEL')
    graph.add(otherTarget)
    const sibling = createTestLink(graph, source, 0, otherTarget, 0)
    setSlotMenuSource(canvas, (slotGraph, target) =>
      getSlotLinkCanvasMenu(canvas, slotGraph, target, vi.fn()),
    )
    const menu = vi
      .spyOn(LiteGraph, 'ContextMenu')
      .mockImplementation(fromPartial<typeof LiteGraph.ContextMenu>(class {}))
    const hiddenIds = () =>
      [link.id, sibling.id].filter(
        (id) =>
          useLinkPresentationStore().getPresentation(graphScopeOf(graph), id)
            ?.hidden,
      )
    return { graph, canvas, source, target, link, sibling, menu, hiddenIds }
  }

  function clickSlotMenuItem(
    canvas: LGraphCanvas,
    node: LGraphNode,
    menu: ReturnType<typeof vi.spyOn<typeof LiteGraph, 'ContextMenu'>>,
    slot: IFoundSlot,
    content: string,
  ) {
    vi.spyOn(node, 'getSlotInPosition').mockReturnValue(slot)
    canvas.processContextMenu(node, event)
    const item = menu.mock.lastCall?.[0].find(
      (option) => typeof option === 'object' && option?.content === content,
    )
    assert(typeof item === 'object' && item)
    void item.callback?.call(fromPartial({}))
  }

  it('keeps the original slot entries above the link entries', () => {
    const { canvas, source, menu } = createFanOut()
    vi.spyOn(source, 'getSlotInPosition').mockReturnValue({
      slot: 0,
      output: source.outputs[0],
      link_pos: [0, 0],
    })

    canvas.processContextMenu(source, event)

    expect(
      menu.mock.lastCall?.[0].map((option) =>
        typeof option === 'object' && option ? option.content : option,
      ),
    ).toEqual([
      'Disconnect Links',
      'Rename Slot',
      null,
      'Go to a linked node',
      'Hide Links',
      'Name Output',
      'Connect to Input',
      'Make Setter',
      'Remove Name',
    ])
  })

  it('opens on the link entries without a separator when the slot has no original entries', () => {
    const { graph, canvas, menu } = createFanOut()
    const lone = new LGraphNode('Lone target')
    lone.addInput('in', 'MODEL')
    lone.inputs[0].nameLocked = true
    graph.add(lone)
    vi.spyOn(lone, 'getSlotInPosition').mockReturnValue({
      slot: 0,
      input: lone.inputs[0],
      link_pos: [0, 0],
    })

    canvas.processContextMenu(lone, event)

    expect(
      menu.mock.lastCall?.[0].map((option) =>
        typeof option === 'object' && option ? option.content : option,
      ),
    ).toEqual(['Connect to Named Output'])
  })

  it('hides every link leaving an output slot', () => {
    const { canvas, source, link, sibling, menu, hiddenIds } = createFanOut()

    clickSlotMenuItem(
      canvas,
      source,
      menu,
      { slot: 0, output: source.outputs[0], link_pos: [0, 0] },
      'Hide Links',
    )

    expect(hiddenIds()).toEqual([link.id, sibling.id])
  })

  it('hides only the link satisfying an input slot', () => {
    const { canvas, target, link, menu, hiddenIds } = createFanOut()

    clickSlotMenuItem(
      canvas,
      target,
      menu,
      { slot: 0, input: target.inputs[0], link_pos: [0, 0] },
      'Hide Link',
    )

    expect(hiddenIds()).toEqual([link.id])
  })

  it('hides the links a slot has when the item is clicked, not when the menu opened', () => {
    const { graph, canvas, source, menu } = createFanOut()
    vi.spyOn(source, 'getSlotInPosition').mockReturnValue({
      slot: 0,
      output: source.outputs[0],
      link_pos: [0, 0],
    })
    canvas.processContextMenu(source, event)
    const late = new LGraphNode('Late target')
    late.addInput('in', 'MODEL')
    graph.add(late)
    const lateLink = createTestLink(graph, source, 0, late, 0)

    const item = menu.mock.lastCall?.[0].find(
      (option) =>
        typeof option === 'object' && option?.content === 'Hide Links',
    )
    assert(typeof item === 'object' && item)
    void item.callback?.call(fromPartial({}))

    expect(
      useLinkPresentationStore().getPresentation(
        graphScopeOf(graph),
        lateLink.id,
      )?.hidden,
    ).toBe(true)
  })

  it('omits the hide action once every slot link is hidden', () => {
    const { canvas, target, menu } = createFanOut()
    const slot: IFoundSlot = {
      slot: 0,
      input: target.inputs[0],
      link_pos: [0, 0],
    }
    clickSlotMenuItem(canvas, target, menu, slot, 'Hide Link')

    canvas.processContextMenu(target, event)

    expect(menu.mock.lastCall?.[0]).not.toContainEqual(
      expect.objectContaining({ content: 'Hide Link' }),
    )
  })
})
