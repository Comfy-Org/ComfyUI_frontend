import { afterEach, expect, it, vi } from 'vitest'

import { LGraph, LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

import { forwardNodeKeyEvent } from './nodeKeyEvents'

vi.mock(import('@/scripts/app'))

afterEach(() => {
  layoutStore.isDraggingVueNodes.value = false
  document.body.replaceChildren()
})

function setup() {
  const graph = new LGraph()
  const node = new LGraphNode('Shortcut')
  graph.add(node)
  const canvasElement = document.createElement('canvas')
  canvasElement.getContext = vi
    .fn()
    .mockReturnValue(createMockCanvasRenderingContext2D())
  const canvas = new LGraphCanvas(canvasElement, graph, {
    skip_render: true,
    skip_events: true
  })
  useCanvasStore().canvas = canvas
  canvas.selectedItems = [node]

  const pane = document.createElement('div')
  pane.addEventListener('keydown', forwardNodeKeyEvent)
  pane.addEventListener('keyup', forwardNodeKeyEvent)
  const nodeElement = document.createElement('div')
  const input = document.createElement('input')
  const editable = document.createElement('div')
  editable.contentEditable = 'true'
  nodeElement.append(input, editable)
  pane.append(nodeElement)
  document.body.append(pane)

  const press = (
    type: 'keydown' | 'keyup',
    key: string,
    target = nodeElement
  ) => target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true }))
  return { canvas, node, nodeElement, input, editable, press }
}

it('delivers key presses on a Vue node to the selected nodes, except while typing in a widget', () => {
  const { node, input, editable, press } = setup()
  const keys: string[] = []
  node.onKeyDown = (event) => keys.push(`down:${event.key}`)
  node.onKeyUp = (event) => keys.push(`up:${event.key}`)

  press('keydown', 'z')
  press('keyup', 'z')
  press('keydown', 'x', input)
  press('keydown', 'x', editable)

  expect(keys).toEqual(['down:z', 'up:z'])
})

it('pans with Space only while dragging Vue nodes', () => {
  const { canvas, node, press } = setup()
  const keys: string[] = []
  node.onKeyDown = (event) => keys.push(event.key)

  press('keydown', ' ')
  expect(canvas.read_only).toBe(false)
  expect(keys).toEqual([])

  layoutStore.isDraggingVueNodes.value = true
  press('keydown', ' ')
  expect(canvas.read_only).toBe(true)
})
