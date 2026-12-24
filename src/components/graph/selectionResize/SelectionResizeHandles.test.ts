import { createTestCanvasElement } from '@comfyorg/litegraph/__fixtures__/canvasTestUtils'
import { runCanvasFramePhase } from '@comfyorg/litegraph/canvas/canvasFrame'
import { LGraph, LGraphCanvas, LGraphNode } from '@comfyorg/litegraph/litegraph'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { markRaw } from 'vue'
import { createI18n } from 'vue-i18n'

import SelectionResizeHandles from '@/components/graph/selectionResize/SelectionResizeHandles.vue'
import en from '@/locales/en/main.json'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })

function nameOf(element: HTMLElement) {
  return element.getAttribute('aria-label')
}

describe('SelectionResizeHandles', () => {
  let canvas: LGraphCanvas
  let nodes: LGraphNode[]

  beforeEach(() => {
    const graph = new LGraph()
    nodes = [0, 230].map((x) => {
      const node = new LGraphNode('Node')
      graph.add(node)
      node.pos = [x, 0]
      node.setSize([200, 100])
      return node
    })
    canvas = markRaw(
      new LGraphCanvas(
        createTestCanvasElement({ cssSize: [1000, 800] }),
        graph,
        { skip_render: true },
      ),
    )
    canvas.selectItems(nodes)
    useCanvasStore().canvas = canvas
  })

  async function renderRightHandle() {
    render(SelectionResizeHandles, { global: { plugins: [i18n] } })
    runCanvasFramePhase(canvas, 'present')
    return screen.findByRole('button', { name: 'Resize selection from right' })
  }

  it('keeps the browser context menu from opening on a handle', async () => {
    const handle = await renderRightHandle()

    const rightClick = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
    })
    handle.dispatchEvent(rightClick)

    expect(rightClick.defaultPrevented).toBe(true)
  })

  it('keeps the dragged handle while the frame is too small to offer it', async () => {
    const user = userEvent.setup()
    const handle = await renderRightHandle()
    await user.pointer({ keys: '[MouseLeft>]', target: handle })

    canvas.ds.scale = 0.05
    runCanvasFramePhase(canvas, 'present')

    await expect
      .poll(() => screen.getAllByRole('button').map(nameOf))
      .toEqual(['Resize selection from right'])

    await user.pointer({ keys: '[/MouseLeft]', target: document.body })
    await expect.poll(() => screen.queryAllByRole('button')).toEqual([])
  })

  it('sends a left press to the canvas when the selection stopped being resizable', async () => {
    const user = userEvent.setup()
    const handle = await renderRightHandle()
    const pressOnCanvas = vi.fn()
    canvas.canvas.addEventListener('pointerdown', pressOnCanvas, {
      capture: true,
    })
    nodes[0].pin(true)

    await user.pointer({ keys: '[MouseLeft>]', target: handle })

    expect(pressOnCanvas).toHaveBeenCalledOnce()
  })

  it('swallows a second press on a handle during a drag', async () => {
    const user = userEvent.setup()
    const handle = await renderRightHandle()
    await user.pointer({ keys: '[MouseLeft>]', target: handle })
    const pressOnCanvas = vi.fn()
    canvas.canvas.addEventListener('pointerdown', pressOnCanvas, {
      capture: true,
    })

    await user.pointer({
      keys: '[TouchA>]',
      target: screen.getByRole('button', { name: 'Resize selection from top' }),
    })

    expect(pressOnCanvas).not.toHaveBeenCalled()
  })
})
