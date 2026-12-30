import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ErrorReporterDependencies } from '@comfyorg/telemetry/reportError'
// @vitest-environment jsdom
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, useTemplateRef } from 'vue'

import { LGraph, LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { reportedError } from '@/testing/reportedError'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

import { useNodeMouseCallbacks } from './useNodeMouseCallbacks'

vi.mock(import('@/scripts/app'))
vi.unmock(import('@comfyorg/telemetry/reportError'))
const { configureErrorReporter } =
  await import('@comfyorg/telemetry/reportError')

function createCanvas(graph: LGraph) {
  const canvasElement = document.createElement('canvas')
  canvasElement.getContext = vi
    .fn()
    .mockReturnValue(createMockCanvasRenderingContext2D())
  const canvas = new LGraphCanvas(canvasElement, graph, {
    skip_render: true,
    skip_events: true,
  })
  useCanvasStore().canvas = canvas
  return canvas
}

function removedOnDoubleClick(testId: string) {
  return {
    'data-testid': testId,
    onDblclick: () => screen.getByTestId(testId).remove(),
  }
}

async function renderHoverHost(nodeId: NodeId) {
  const Host = defineComponent(() => {
    const root = useTemplateRef<HTMLElement>('root')
    useNodeMouseCallbacks(nodeId, root)
    return () =>
      h('div', { ref: 'root', 'data-testid': 'node' }, [
        h('span', removedOnDoubleClick('title')),
        h('canvas', {
          'data-testid': 'widget',
          onPointermove: (e: PointerEvent) => e.stopPropagation(),
        }),
        h('div', { class: 'lg-node-widget' }, [
          h('input', { 'data-testid': 'widget-input' }),
        ]),
        h('div', { class: 'lg-slot', 'data-testid': 'slot' }, [
          h('span', removedOnDoubleClick('slot-part')),
        ]),
      ])
  })
  render(Host)
  await nextTick()
  const nodeEl = screen.getByTestId('node')
  const widgetEl = screen.getByTestId('widget')
  const doubleClick = (element: HTMLElement) =>
    element.dispatchEvent(
      new MouseEvent('dblclick', { clientX: 130, clientY: 245, bubbles: true }),
    )
  return {
    doubleClick: () => doubleClick(nodeEl),
    doubleClickOn: (testId: string) => doubleClick(screen.getByTestId(testId)),
    enter: () =>
      nodeEl.dispatchEvent(
        new PointerEvent('pointerenter', { clientX: 130, clientY: 245 }),
      ),
    move: () =>
      widgetEl.dispatchEvent(
        new PointerEvent('pointermove', {
          clientX: 130,
          clientY: 245,
          bubbles: true,
        }),
      ),
    leave: () =>
      nodeEl.dispatchEvent(
        new PointerEvent('pointerleave', { clientX: 600, clientY: 245 }),
      ),
    down: () =>
      widgetEl.dispatchEvent(
        new PointerEvent('pointerdown', {
          clientX: 130,
          clientY: 245,
          button: 0,
          pointerId: 1,
          bubbles: true,
        }),
      ),
    release: (pointerId = 1) =>
      window.dispatchEvent(
        new PointerEvent('pointerup', { button: 0, pointerId }),
      ),
  }
}

function recordHover(node: LGraphNode, calls: [string, number[]?][]) {
  node.onMouseEnter = () => calls.push(['enter'])
  node.onMouseMove = (_e, pos) => calls.push(['move', [...pos]])
  node.onMouseLeave = () => calls.push(['leave'])
}

describe('useNodeMouseCallbacks', () => {
  let throwingNodeTypes = 0

  it('calls the node hover callbacks with node-relative positions, even when a widget stops propagation', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('Comparer')
    node.pos = [100, 200]
    graph.add(node)
    const calls: [string, number[]?][] = []
    recordHover(node, calls)
    createCanvas(graph)
    await nextTick()

    const pointer = await renderHoverHost(node.id)
    pointer.enter()
    pointer.move()
    pointer.leave()

    expect(calls).toEqual([['enter'], ['move', [30, 45]], ['leave']])
  })

  it('calls onMouseDown with a node-relative position and reports the canvas pointer down until release', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('Comparer')
    node.pos = [100, 200]
    graph.add(node)
    const canvas = createCanvas(graph)
    const downs: { pos: number[]; pointerIsDown: boolean }[] = []
    node.onMouseDown = (_e, pos, eventCanvas) => {
      downs.push({ pos: [...pos], pointerIsDown: eventCanvas.pointer_is_down })
      return false
    }
    await nextTick()

    const pointer = await renderHoverHost(node.id)
    pointer.down()
    pointer.release(2)
    const heldAfterOtherPointerRelease = canvas.pointer_is_down
    pointer.release()

    expect(downs).toEqual([{ pos: [30, 45], pointerIsDown: true }])
    expect(heldAfterOtherPointerRelease).toBe(true)
    expect(canvas.pointer_is_down).toBe(false)
  })

  it('does not call onMouseDown while the canvas is select-only', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('Comparer')
    graph.add(node)
    const canvas = createCanvas(graph)
    canvas.selectOnly = true
    const onMouseDown = vi.fn(() => false)
    node.onMouseDown = onMouseDown
    await nextTick()

    const pointer = await renderHoverHost(node.id)
    pointer.down()

    expect(onMouseDown).not.toHaveBeenCalled()
    expect(canvas.pointer_is_down).toBe(false)
  })

  it.for([
    { nodeAllowsInteraction: false, calls: 0 },
    { nodeAllowsInteraction: true, calls: 1 },
  ])(
    'calls onMouseDown $calls time(s) on a non-interactive canvas when the node allow_interaction is $nodeAllowsInteraction, as the canvas renderer does',
    async ({ nodeAllowsInteraction, calls }) => {
      const graph = new LGraph()
      const node = new LGraphNode('Comparer')
      node.flags.allow_interaction = nodeAllowsInteraction
      graph.add(node)
      createCanvas(graph).allow_interaction = false
      const onMouseDown = vi.fn(() => false)
      node.onMouseDown = onMouseDown
      await nextTick()

      const pointer = await renderHoverHost(node.id)
      pointer.down()
      pointer.release()

      expect(onMouseDown).toHaveBeenCalledTimes(calls)
    },
  )

  it('calls onDblClick with a node-relative position for a double click on the node, as the canvas renderer does', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('Opener')
    node.pos = [100, 200]
    graph.add(node)
    const canvas = createCanvas(graph)
    const clicks: {
      event: { type: string; canvasX: number; canvasY: number }
      isPointerEvent: boolean
      pos: number[]
      canvas: LGraphCanvas
      activeCanvas: LGraphCanvas
    }[] = []
    node.onDblClick = (e, pos, eventCanvas) => {
      clicks.push({
        event: { type: e.type, canvasX: e.canvasX, canvasY: e.canvasY },
        isPointerEvent: 'pointerId' in e,
        pos: [...pos],
        canvas: eventCanvas,
        activeCanvas: LGraphCanvas.active_canvas,
      })
    }
    await nextTick()

    const pointer = await renderHoverHost(node.id)
    pointer.doubleClick()

    expect(clicks).toEqual([
      {
        event: { type: 'dblclick', canvasX: 130, canvasY: 245 },
        isPointerEvent: false,
        pos: [30, 45],
        canvas,
        activeCanvas: canvas,
      },
    ])
  })

  it('calls onDblClick for a double click on a node part that removes itself while the event bubbles, as the title editor does', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('Opener')
    graph.add(node)
    createCanvas(graph)
    const onDblClick = vi.fn()
    node.onDblClick = onDblClick
    await nextTick()

    const pointer = await renderHoverHost(node.id)
    pointer.doubleClickOn('title')

    expect(onDblClick).toHaveBeenCalledOnce()
  })

  it.for([
    { target: 'a widget', testId: 'widget-input' },
    { target: 'a slot', testId: 'slot' },
    {
      target: 'a slot part that removes itself while the event bubbles',
      testId: 'slot-part',
    },
  ])('leaves a double click on $target to it', async ({ testId }) => {
    const graph = new LGraph()
    const node = new LGraphNode('Opener')
    graph.add(node)
    createCanvas(graph)
    const onDblClick = vi.fn()
    node.onDblClick = onDblClick
    await nextTick()

    const pointer = await renderHoverHost(node.id)
    pointer.doubleClickOn(testId)

    expect(onDblClick).not.toHaveBeenCalled()
  })

  it.for([
    {
      mode: 'read-only',
      nodeAllowsInteraction: true,
      restrict: (canvas: LGraphCanvas) => (canvas.read_only = true),
    },
    {
      mode: 'select-only',
      nodeAllowsInteraction: true,
      restrict: (canvas: LGraphCanvas) => (canvas.selectOnly = true),
    },
    {
      mode: 'non-interactive',
      nodeAllowsInteraction: false,
      restrict: (canvas: LGraphCanvas) => (canvas.allow_interaction = false),
    },
  ])(
    'does not call onDblClick while the canvas is $mode (node allow_interaction: $nodeAllowsInteraction)',
    async ({ restrict, nodeAllowsInteraction }) => {
      const graph = new LGraph()
      const node = new LGraphNode('Opener')
      node.flags.allow_interaction = nodeAllowsInteraction
      graph.add(node)
      restrict(createCanvas(graph))
      const onDblClick = vi.fn()
      node.onDblClick = onDblClick
      await nextTick()

      const pointer = await renderHoverHost(node.id)
      pointer.doubleClick()

      expect(onDblClick).not.toHaveBeenCalled()
    },
  )

  it('calls onDblClick on a non-interactive canvas when the node allows interaction, as the canvas renderer does', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('Opener')
    node.flags.allow_interaction = true
    graph.add(node)
    createCanvas(graph).allow_interaction = false
    const onDblClick = vi.fn()
    node.onDblClick = onDblClick
    await nextTick()

    const pointer = await renderHoverHost(node.id)
    pointer.doubleClick()

    expect(onDblClick).toHaveBeenCalledOnce()
  })

  it('delivers the leave to the node that received the enter after the graph changes', async () => {
    const entered = new LGraphNode('Comparer')
    const firstGraph = new LGraph()
    firstGraph.add(entered)
    const sameId = new LGraphNode('Comparer')
    const secondGraph = new LGraph()
    secondGraph.add(sameId)
    expect(sameId.id).toBe(entered.id)
    const enteredCalls: [string, number[]?][] = []
    const sameIdCalls: [string, number[]?][] = []
    recordHover(entered, enteredCalls)
    recordHover(sameId, sameIdCalls)
    const canvas = createCanvas(firstGraph)
    await nextTick()

    const pointer = await renderHoverHost(entered.id)
    pointer.enter()
    canvas.setGraph(secondGraph)
    pointer.leave()

    expect(enteredCalls).toEqual([['enter'], ['leave']])
    expect(sameIdCalls).toEqual([])
  })

  it('reports a throwing hover callback once and keeps delivering the others', async () => {
    const captureException =
      vi.fn<ErrorReporterDependencies['captureException']>()
    configureErrorReporter({
      captureException,
      isSentryEnabled: () => true,
      isCloud: () => false,
      isHostTelemetryEnabled: () => false,
      getDesktopTelemetry: () => undefined,
    })
    const graph = new LGraph()
    const node = new LGraphNode('ThrowingHover')
    node.type = `ThrowingHover-${++throwingNodeTypes}`
    graph.add(node)
    const calls: [string, number[]?][] = []
    recordHover(node, calls)
    node.onMouseMove = () => {
      throw new Error('hover failed')
    }
    createCanvas(graph)
    await nextTick()

    const pointer = await renderHoverHost(node.id)
    pointer.enter()
    pointer.move()
    pointer.move()
    pointer.leave()

    expect(calls).toEqual([['enter'], ['leave']])
    expect(captureException).toHaveBeenCalledExactlyOnceWith(
      ...reportedError(expect.any(Error), {
        errorType: 'failure_invoking_node_mouse_callback',
      }),
    )
  })

  it('does not reread callback diagnostic tags on duplicate failures', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('DiagnosticGetter')
    graph.add(node)
    const nodeType = `DiagnosticGetter-${++throwingNodeTypes}`
    const type = vi.fn(() => nodeType)
    Object.defineProperty(node, 'type', { get: type, configurable: true })
    const calls: [string, number[]?][] = []
    recordHover(node, calls)
    node.onMouseMove = () => {
      throw new Error('move failed')
    }
    createCanvas(graph)
    await nextTick()
    const pointer = await renderHoverHost(node.id)
    pointer.enter()
    type.mockClear()
    type.mockImplementationOnce(() => nodeType)
    type.mockImplementationOnce(() => nodeType)
    type.mockImplementation(() => {
      throw new Error('repeated diagnostic read')
    })

    pointer.move()
    pointer.move()
    pointer.leave()

    expect(calls).toEqual([['enter'], ['leave']])
    expect(type).toHaveBeenCalledTimes(2)
  })
})
