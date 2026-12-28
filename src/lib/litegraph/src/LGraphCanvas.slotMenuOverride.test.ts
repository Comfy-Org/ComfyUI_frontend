import type { IFoundSlot } from '@comfyorg/graph-model/slots'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import type { CanvasPointerEvent } from '@/lib/litegraph/src/litegraph'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas,
} from '@/utils/__tests__/canvasTestUtils'

function createSlotMenuFixture() {
  const graph = new LGraph()
  const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
  onTestFinished(() => canvas.unbindEvents())
  const node = new LGraphNode('Custom')
  node.addOutput('out', 'MODEL')
  graph.add(node)
  const slot: IFoundSlot = {
    slot: 0,
    output: node.outputs[0],
    link_pos: [0, 0],
  }
  vi.spyOn(node, 'getSlotInPosition').mockReturnValue(slot)
  const menu = vi
    .spyOn(LiteGraph, 'ContextMenu')
    .mockImplementation(fromPartial<typeof LiteGraph.ContextMenu>(class {}))
  const event = fromPartial<CanvasPointerEvent>({ canvasX: 10, canvasY: 20 })
  return { canvas, node, menu, event }
}

describe('LGraphCanvas slot menu override', () => {
  it('opens no menu when getSlotMenuOptions returns nothing', () => {
    const { canvas, node, menu, event } = createSlotMenuFixture()
    node.getSlotMenuOptions = () => undefined

    expect(() => canvas.processContextMenu(node, event)).not.toThrow()
    expect(menu).not.toHaveBeenCalled()
  })

  it('opens the menu returned by getSlotMenuOptions', () => {
    const { canvas, node, menu, event } = createSlotMenuFixture()
    const items = [{ content: 'Custom item' }]
    node.getSlotMenuOptions = () => items

    canvas.processContextMenu(node, event)

    expect(menu).toHaveBeenCalledOnce()
    expect(menu.mock.lastCall?.[0]).toBe(items)
  })
})
