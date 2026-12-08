import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it } from 'vitest'
import { markRaw } from 'vue'
import { createI18n } from 'vue-i18n'

import SelectionResizeHandles from '@/components/graph/selectionResize/SelectionResizeHandles.vue'
import { runCanvasFramePhase } from '@/lib/litegraph/src/canvas/canvasFrame'
import { LGraph, LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import en from '@/locales/en/main.json'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { createTestCanvasElement } from '@/utils/__tests__/canvasTestUtils'

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })

describe('SelectionResizeHandles', () => {
  let canvas: LGraphCanvas

  beforeEach(() => {
    const graph = new LGraph()
    const nodes = [0, 230].map((x) => {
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
        { skip_render: true }
      )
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
      cancelable: true
    })
    handle.dispatchEvent(rightClick)

    expect(rightClick.defaultPrevented).toBe(true)
  })
})
