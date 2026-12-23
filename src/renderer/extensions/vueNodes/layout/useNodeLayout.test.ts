import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { UUID } from '@comfyorg/graph-model/uuid'
import { layoutStore } from '@comfyorg/graph-state/layout/layoutStore'
import { LayoutSource } from '@comfyorg/graph-state/layout/types'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvasElement,
  stubCanvasGetContext,
} from '@comfyorg/litegraph/__fixtures__/canvasTestUtils'
import { LGraph, LGraphCanvas } from '@comfyorg/litegraph/litegraph'
import { render } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import { useNodeLayout } from './useNodeLayout'

const FIRST_WORKFLOW: UUID = 'first-workflow'
const SECOND_WORKFLOW: UUID = 'second-workflow'
const NODE = toNodeId('7')

function createNode(graphId: UUID, x: number): void {
  layoutStore.applyOperation({
    type: 'createNode',
    graphId,
    nodeId: NODE,
    layout: {
      id: NODE,
      position: { x, y: 0 },
      size: { width: 200, height: 100 },
      zIndex: 0,
      visible: true,
      bounds: { x, y: 0, width: 200, height: 100 },
    },
    timestamp: 1,
    source: LayoutSource.Canvas,
    actor: 'test',
  })
}

const NodeLayoutHost = defineComponent({
  setup() {
    const { position } = useNodeLayout(NODE)
    return () => position.value.x
  },
})

describe('useNodeLayout', () => {
  beforeEach(() => {
    layoutStore.resetForTests()
    createNode(FIRST_WORKFLOW, 100)
    createNode(SECOND_WORKFLOW, 200)
    Object.assign(useCanvasStore(), { rootGraphId: FIRST_WORKFLOW })
  })

  it('follows layout changes when the workflow changes', async () => {
    const { container } = render(NodeLayoutHost)
    expect(container.textContent).toBe('100')

    Object.assign(useCanvasStore(), { rootGraphId: SECOND_WORKFLOW })
    await nextTick()
    expect(container.textContent).toBe('200')

    layoutStore.applyOperation({
      type: 'moveNode',
      graphId: SECOND_WORKFLOW,
      nodeId: NODE,
      position: { x: 300, y: 0 },
      timestamp: 2,
      source: LayoutSource.Canvas,
      actor: 'test',
    })
    await nextTick()
    expect(container.textContent).toBe('300')
  })

  it('presents the latest position only when the canvas draws it', async () => {
    stubCanvasGetContext()
    const canvas = new LGraphCanvas(
      createTestCanvasElement({
        ctx: createMockCanvasRenderingContext2D({ drawImage: vi.fn() }),
      }),
      new LGraph(),
      { skip_render: true, skip_events: true },
    )
    useCanvasStore().canvas = canvas
    const { container } = render(NodeLayoutHost)

    layoutStore.applyOperation({
      type: 'moveNode',
      graphId: FIRST_WORKFLOW,
      nodeId: NODE,
      position: { x: 137, y: 59 },
      timestamp: 2,
      source: LayoutSource.Vue,
    })
    await nextTick()
    expect(container.textContent).toBe('100')

    canvas.setCanvas(
      createTestCanvasElement({
        ctx: createMockCanvasRenderingContext2D({ drawImage: vi.fn() }),
      }),
      true,
    )
    canvas.draw()
    await nextTick()
    expect(container.textContent).toBe('137')

    layoutStore.applyOperation({
      type: 'moveNode',
      graphId: FIRST_WORKFLOW,
      nodeId: NODE,
      position: { x: 174, y: 71 },
      timestamp: 3,
      source: LayoutSource.Vue,
    })
    canvas.draw()
    await nextTick()
    expect(container.textContent).toBe('174')
  })
})
