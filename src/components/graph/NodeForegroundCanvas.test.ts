import { fromPartial } from '@total-typescript/shoehorn'
import { render } from '@testing-library/vue'
import { assert, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'

import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { reportError } from '@comfyorg/telemetry/reportError'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvasElement
} from '@/utils/__tests__/canvasTestUtils'

import NodeForegroundCanvas from './NodeForegroundCanvas.vue'

vi.mock(import('@comfyorg/telemetry/reportError'))

type Matrix = [number, number, number, number, number, number]
type Operation =
  | { kind: 'text'; text: string; at: [number, number]; alpha: number }
  | { kind: 'clear'; rect: [number, number, number, number]; coverage: number }

const DEVICE_PIXEL_RATIO = 2
const CSS_WIDTH = 800
const CSS_HEIGHT = 600

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5]
  ]
}

function createDeviceSpaceRecorder(element: HTMLCanvasElement) {
  const operations: Operation[] = []
  let matrix: Matrix = [1, 0, 0, 1, 0, 0]
  let clippedOut = false
  const saved: {
    matrix: Matrix
    alpha: number
    composite: GlobalCompositeOperation
    clippedOut: boolean
  }[] = []
  const toDevice = (x: number, y: number): [number, number] => [
    matrix[0] * x + matrix[2] * y + matrix[4],
    matrix[1] * x + matrix[3] * y + matrix[5]
  ]
  const recordClear = (
    x: number,
    y: number,
    width: number,
    height: number,
    coverage: number
  ) => {
    if (clippedOut) return
    const [left, top] = toDevice(x, y)
    const [right, bottom] = toDevice(x + width, y + height)
    operations.push({
      kind: 'clear',
      rect: [left, top, right - left, bottom - top],
      coverage
    })
  }
  const ctx: CanvasRenderingContext2D = createMockCanvasRenderingContext2D({
    canvas: element,
    save: () => {
      saved.push({
        matrix,
        alpha: ctx.globalAlpha,
        composite: ctx.globalCompositeOperation,
        clippedOut
      })
    },
    restore: () => {
      const state = saved.pop()
      if (!state) return
      matrix = state.matrix
      ctx.globalAlpha = state.alpha
      ctx.globalCompositeOperation = state.composite
      clippedOut = state.clippedOut
    },
    clip: () => {
      clippedOut = true
    },
    resetTransform: () => {
      matrix = [1, 0, 0, 1, 0, 0]
    },
    getTransform: () => {
      const [a, b, c, d, e, f] = matrix
      return fromPartial<DOMMatrix>({ a, b, c, d, e, f })
    },
    setTransform: (...args: Matrix | [DOMMatrix2DInit?]) => {
      if (args.length === 6) {
        matrix = args
        return
      }
      const [m] = args
      matrix = [
        m?.a ?? 1,
        m?.b ?? 0,
        m?.c ?? 0,
        m?.d ?? 1,
        m?.e ?? 0,
        m?.f ?? 0
      ]
    },
    translate: (x: number, y: number) => {
      matrix = multiply(matrix, [1, 0, 0, 1, x, y])
    },
    scale: (x: number, y: number) => {
      matrix = multiply(matrix, [x, 0, 0, y, 0, 0])
    },
    fillText: (text: string, x: number, y: number) => {
      if (clippedOut) return
      operations.push({
        kind: 'text',
        text,
        at: toDevice(x, y),
        alpha: ctx.globalAlpha
      })
    },
    clearRect: (x: number, y: number, width: number, height: number) =>
      recordClear(x, y, width, height, 1),
    fillRect: (x: number, y: number, width: number, height: number) => {
      if (ctx.globalCompositeOperation === 'destination-out')
        recordClear(x, y, width, height, ctx.globalAlpha)
    },
    globalCompositeOperation: 'source-over'
  })
  return { ctx, operations }
}

async function renderOverlay() {
  const previousMode = LiteGraph.vueNodesMode
  LiteGraph.vueNodesMode = true
  onTestFinished(() => {
    LiteGraph.vueNodesMode = previousMode
  })
  const graph = new LGraph()
  const canvas = new LGraphCanvas(
    createTestCanvasElement({
      width: CSS_WIDTH * DEVICE_PIXEL_RATIO,
      height: CSS_HEIGHT * DEVICE_PIXEL_RATIO,
      cssSize: [CSS_WIDTH, CSS_HEIGHT]
    }),
    graph,
    { skip_events: true, skip_render: true }
  )
  let recorder: ReturnType<typeof createDeviceSpaceRecorder> | undefined
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    function (this: HTMLCanvasElement, _contextId: string) {
      Object.defineProperty(this, 'clientWidth', { value: CSS_WIDTH })
      recorder ??= createDeviceSpaceRecorder(this)
      return recorder.ctx
    } as HTMLCanvasElement['getContext']
  )
  const view = render(NodeForegroundCanvas, { props: { canvas } })
  await nextTick()
  assert.exists(recorder)
  const { operations } = recorder
  function frame() {
    operations.length = 0
    canvas.draw(true)
    return [...operations]
  }
  return { graph, canvas, frame, unmount: view.unmount }
}

function addNode(graph: LGraph, title: string, pos: [number, number]) {
  const node = new LGraphNode(title)
  graph.add(node)
  node.pos = pos
  node.size = [200, 100]
  return node
}

function stackNodes(order: LGraphNode[]) {
  vi.spyOn(layoutStore, 'getNodeLayout').mockImplementation((_, nodeId) =>
    fromPartial({ zIndex: order.findIndex((node) => node.id === nodeId) })
  )
}

it('draws hooks in device space under the camera, including above the node body, until unmounted', async () => {
  const { graph, canvas, frame, unmount } = await renderOverlay()
  canvas.ds.scale = 2
  canvas.ds.offset = [10, 20]
  const node = addNode(graph, 'labelled', [100, 50])
  const following = addNode(graph, 'following', [250, 50])
  node.mode = LGraphEventMode.BYPASS
  const calls: string[] = []
  node.onDrawForeground = function (context, owner, element) {
    calls.push(
      `${owner === canvas}:${element === canvas.canvas}:${owner.current_node === this}`
    )
    context.fillText('badge', 5, -20)
  }

  const zoom = DEVICE_PIXEL_RATIO * 2
  expect(frame()).toContainEqual({
    kind: 'text',
    text: 'badge',
    at: [zoom * (100 + 5 + 10), zoom * (50 - 20 + 20)],
    alpha: 0.5
  })
  expect(calls).toEqual(['true:true:true'])
  expect(canvas.current_node).toBe(following)

  node.pos = [10000, 10000]
  expect(frame()).toEqual([
    {
      kind: 'clear',
      rect: [
        0,
        0,
        CSS_WIDTH * DEVICE_PIXEL_RATIO,
        CSS_HEIGHT * DEVICE_PIXEL_RATIO
      ],
      coverage: 1
    }
  ])
  expect(frame()).toEqual([])

  node.pos = [100, 50]
  expect(frame()).toContainEqual(expect.objectContaining({ text: 'badge' }))

  unmount()
  expect(frame()).toEqual([])
  expect(reportError).not.toHaveBeenCalled()
})

it.for([
  {
    case: 'a node stacked above hides it',
    above: true,
    mode: LGraphEventMode.ALWAYS,
    coverage: 1
  },
  {
    case: 'a bypassed node stacked above hides it by its opacity',
    above: true,
    mode: LGraphEventMode.BYPASS,
    coverage: 0.5
  },
  {
    case: 'a node stacked below leaves it',
    above: false,
    mode: LGraphEventMode.ALWAYS,
    coverage: 1
  }
])('$case', async ({ above, mode, coverage }) => {
  const { graph, frame } = await renderOverlay()
  const labelled = addNode(graph, 'labelled', [100, 100])
  const other = addNode(graph, 'other', [150, 120])
  other.mode = mode
  labelled.onDrawForeground = (context) => context.fillText('label', 0, 0)
  stackNodes(above ? [labelled, other] : [other, labelled])

  const operations = frame()

  const otherArea = {
    kind: 'clear',
    rect: [
      DEVICE_PIXEL_RATIO * 150,
      DEVICE_PIXEL_RATIO * (120 - LiteGraph.NODE_TITLE_HEIGHT),
      DEVICE_PIXEL_RATIO * 200,
      DEVICE_PIXEL_RATIO * (100 + LiteGraph.NODE_TITLE_HEIGHT)
    ],
    coverage
  }
  const label = operations.findIndex((operation) => operation.kind === 'text')
  expect(label).toBeGreaterThan(-1)
  expect(operations.slice(label)).toEqual(
    above ? [operations[label], otherArea] : [operations[label]]
  )
})

it('reports a throwing hook once and keeps drawing the others in place', async () => {
  const { graph, frame } = await renderOverlay()
  const failure = new Error('extension failed')
  const broken = addNode(graph, 'broken', [100, 100])
  const brokenDraws = vi.fn((context: CanvasRenderingContext2D) => {
    context.save()
    context.clip()
    context.save()
    context.translate(1000, 1000)
    context.fillText('partial', 0, 0)
    throw failure
  })
  broken.onDrawForeground = brokenDraws
  const healthy = addNode(graph, 'healthy', [400, 100])
  healthy.onDrawForeground = (context) => context.fillText('healthy', 0, 0)
  const healthyDrawing = {
    kind: 'text',
    text: 'healthy',
    at: [DEVICE_PIXEL_RATIO * 400, DEVICE_PIXEL_RATIO * 100],
    alpha: 1
  }

  expect(frame()).toEqual(
    expect.arrayContaining([
      {
        kind: 'clear',
        rect: [
          DEVICE_PIXEL_RATIO * 400,
          DEVICE_PIXEL_RATIO * (100 - LiteGraph.NODE_TITLE_HEIGHT),
          DEVICE_PIXEL_RATIO * 200,
          DEVICE_PIXEL_RATIO * (100 + LiteGraph.NODE_TITLE_HEIGHT)
        ],
        coverage: 1
      },
      healthyDrawing
    ])
  )
  expect(frame()).toEqual([
    {
      kind: 'clear',
      rect: [
        0,
        0,
        CSS_WIDTH * DEVICE_PIXEL_RATIO,
        CSS_HEIGHT * DEVICE_PIXEL_RATIO
      ],
      coverage: 1
    },
    healthyDrawing
  ])
  expect(brokenDraws).toHaveBeenCalledOnce()
  expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
    surface: 'graph',
    errorType: 'failure_drawing_node_foreground',
    tags: { node_type: broken.type }
  })
})
