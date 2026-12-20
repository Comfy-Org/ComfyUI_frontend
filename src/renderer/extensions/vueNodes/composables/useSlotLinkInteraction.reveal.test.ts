import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'

import {
  useCanvasPositionConversion,
  useSharedCanvasPositionConversion,
} from '@/composables/element/useCanvasPositionConversion'
import {
  clearRootLinkReveals,
  isLinkRevealed,
} from '@/lib/litegraph/src/canvas/linkRevealState'
import {
  CanvasPointer,
  LGraph,
  LGraphNode,
} from '@/lib/litegraph/src/litegraph'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useSlotLinkDragUIState } from '@/renderer/core/canvas/links/slotLinkDragUIState'
import { app } from '@/scripts/app'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas,
} from '@/utils/__tests__/canvasTestUtils'
import { createTestLink } from '@/utils/__tests__/litegraphTestUtils'

import {
  isRerouteVisibleForLinkDrag,
  useSlotLinkInteraction,
} from './useSlotLinkInteraction'
import { useSlotLinkReveal } from './useSlotLinkReveal'

vi.mock(import('@/scripts/app'))
vi.mock(import('@/composables/element/useCanvasPositionConversion'), {
  spy: true,
})

function createFixture() {
  const graph = new LGraph()
  const ctx = createMockCanvasRenderingContext2D()
  const canvas = createTestCanvas(graph, ctx)
  const canvasStore = useCanvasStore()
  canvasStore.canvas = canvas
  vi.spyOn(app, 'canvas', 'get').mockReturnValue(canvas)
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(null)
  const scope = effectScope()
  const converter = scope.run(() =>
    useCanvasPositionConversion(canvas.canvas, canvas),
  )
  assert.exists(converter)
  vi.mocked(useSharedCanvasPositionConversion).mockReturnValue(converter)
  const [source, target, otherSource, otherTarget] = [0, 1, 2, 3].map((i) => {
    const node = new LGraphNode(`Node ${i}`)
    node.addInput('in', 'MODEL')
    node.addOutput('out', 'MODEL')
    graph.add(node)
    node.pos = [100 + i * 250, 200]
    node.updateArea(ctx)
    return node
  })
  const link = createTestLink(graph, source, 0, target, 0)
  const otherLink = createTestLink(graph, otherSource, 0, otherTarget, 0)
  const graphScope = graphScopeOf(graph)
  useLinkPresentationStore().patch(graphScope, link.id, { hidden: true })
  useLinkPresentationStore().patch(graphScope, otherLink.id, { hidden: true })
  onTestFinished(() => {
    scope.stop()
    canvas.linkConnector.reset()
    useSlotLinkDragUIState().endDrag()
    clearRootLinkReveals(graphScope.rootGraphId)
    canvas.unbindEvents()
    canvasStore.canvas = null
  })

  function slot(node: LGraphNode, type: 'input' | 'output' = 'output') {
    const slotScope = effectScope()
    onTestFinished(() => slotScope.stop())
    const options = { nodeId: node.id, index: 0, type }
    const handlers = slotScope.run(() => ({
      ...useSlotLinkInteraction(options),
      ...useSlotLinkReveal(options),
    }))
    assert.exists(handlers)
    const { onPointerDown } = handlers
    function down(pointerId = 1, modifiers: PointerEventInit = {}) {
      onPointerDown(
        new PointerEvent('pointerdown', {
          pointerId,
          button: 0,
          clientX: 400,
          clientY: 300,
          ...modifiers,
        }),
      )
    }
    function drag(pointerId = 1, modifiers: PointerEventInit = {}) {
      down(pointerId, modifiers)
      movePointer(pointerId)
    }
    return { ...handlers, down, drag, stop: () => slotScope.stop() }
  }
  return {
    graph,
    canvas,
    source,
    target,
    otherSource,
    otherTarget,
    link,
    otherLink,
    graphScope,
    slot,
  }
}

function movePointer(pointerId: number) {
  window.dispatchEvent(
    new PointerEvent('pointermove', {
      pointerId,
      clientX: 400 + CanvasPointer.maxClickDrift + 1,
      clientY: 300,
    }),
  )
}

function finish(type: 'pointerup' | 'pointercancel') {
  window.dispatchEvent(
    new PointerEvent(type, {
      pointerId: 1,
      button: 0,
      clientX: 400,
      clientY: 300,
    }),
  )
}

describe('hidden link visibility during slot drags', () => {
  it('starts no link drag and reveals nothing while a press stays within the click drift', () => {
    const f = createFixture()
    f.slot(f.source).down()

    expect([
      f.canvas.linkConnector.isConnecting,
      isLinkRevealed(f.graphScope.rootGraphId, f.link.id),
    ]).toEqual([false, false])
  })

  it.for(['input', 'output'] as const)(
    'keeps a hidden reroute available after leaving the %s slot',
    (type) => {
      const f = createFixture()
      const reroute = f.graph.createReroute([250, 200], f.link)
      assert.exists(reroute)
      const slot = f.slot({ input: f.target, output: f.source }[type], type)
      slot.revealLinks()
      slot.drag()
      slot.unrevealLinks()

      expect(isRerouteVisibleForLinkDrag(f.graph, reroute)).toBe(true)
    },
  )

  it('releases Space panning when the slot pointer cancels before blur', async () => {
    const f = createFixture()
    f.slot(f.source).drag()
    await nextTick()
    f.canvas.processKey(new KeyboardEvent('keydown', { key: ' ' }))
    expect(f.canvas.read_only).toBe(true)
    finish('pointercancel')
    window.dispatchEvent(new Event('blur'))
    expect(f.canvas.read_only).toBe(false)
    expect(f.canvas.dragging_canvas).toBe(false)
  })

  it('keeps the last drag origin when the source output is removed before cancellation', async () => {
    const f = createFixture()
    f.source.addOutput('other', 'MODEL')
    f.slot(f.source).drag()
    await nextTick()
    const link = f.canvas.linkConnector.renderLinks.at(0)
    assert.exists(link)
    const origin = [...link.fromPos]

    f.source.removeOutput(0)
    f.source.pos = [600, 400]
    movePointer(1)
    finish('pointercancel')

    expect(link.fromPos).toEqual(origin)
    expect(f.canvas.linkConnector.isConnecting).toBe(false)
  })

  it('cancels the slot drag and hides revealed links on window blur', async () => {
    const f = createFixture()
    f.slot(f.source).drag()
    await nextTick()
    expect(f.canvas.linkConnector.isConnecting).toBe(true)
    expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(true)

    window.dispatchEvent(new Event('blur'))

    expect(f.canvas.linkConnector.isConnecting).toBe(false)
    expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(false)
  })

  it.for(['pointerup', 'pointercancel', 'dispose'] as const)(
    'releases the drag reveal on %s',
    async (ending) => {
      const f = createFixture()
      const slot = f.slot(f.source)
      slot.revealLinks()
      slot.drag()
      slot.unrevealLinks()
      expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(true)
      await nextTick()
      const endings = {
        pointerup: () => finish('pointerup'),
        pointercancel: () => finish('pointercancel'),
        dispose: slot.stop,
      }
      endings[ending]()

      expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(false)
    },
  )

  it('preserves the drag reveal across another hover and preserves that hover on completion', async () => {
    const f = createFixture()
    const source = f.slot(f.source)
    const other = f.slot(f.otherSource)
    source.drag()
    other.revealLinks()
    expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(true)
    await nextTick()
    finish('pointerup')

    expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(false)
    expect(isLinkRevealed(f.graphScope.rootGraphId, f.otherLink.id)).toBe(true)
  })

  it('does not replace the drag reveal when the connector rejects another start', () => {
    const f = createFixture()
    f.slot(f.source).drag(1)
    f.slot(f.otherSource).drag(2)

    expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(true)
    expect(isLinkRevealed(f.graphScope.rootGraphId, f.otherLink.id)).toBe(false)
  })

  it.for(['input', 'output'] as const)(
    'preserves the %s disconnect shortcut during another drag',
    (type) => {
      const f = createFixture()
      f.slot(f.source).drag(1)
      f.slot({ input: f.otherTarget, output: f.otherSource }[type], type).drag(
        2,
        { ctrlKey: true, altKey: true },
      )

      expect(f.graph.getLink(f.otherLink.id)).toBeUndefined()
    },
  )

  it('records an independent input disconnect even if the original drag blurs', () => {
    const f = createFixture()
    const captureCanvasState = vi.fn()
    useWorkflowStore().activeWorkflow = fromPartial<LoadedComfyWorkflow>({
      changeTracker: { captureCanvasState },
    })
    f.slot(f.source).drag(1)
    const pending = f.canvas.linkConnector.renderLinks.at(0)
    assert.exists(pending)
    f.slot(f.otherTarget, 'input').down(2, { ctrlKey: true, altKey: true })
    expect(f.graph.getLink(f.otherLink.id)).toBeUndefined()
    expect(f.canvas.linkConnector.renderLinks.at(0)).toBe(pending)
    expect(captureCanvasState).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event('blur'))
    expect(f.canvas.linkConnector.isConnecting).toBe(false)
    expect(captureCanvasState).toHaveBeenCalledTimes(1)
  })

  it.for(['blur', 'pointercancel', 'pointerup'] as const)(
    'records a modified input drag exactly once on %s',
    (ending) => {
      const f = createFixture()
      const captureCanvasState = vi.fn()
      useWorkflowStore().activeWorkflow = fromPartial<LoadedComfyWorkflow>({
        changeTracker: { captureCanvasState },
      })
      f.slot(f.target, 'input').drag(1, { ctrlKey: true, altKey: true })
      expect(f.graph.getLink(f.link.id)).toBeUndefined()
      expect(f.canvas.linkConnector.isConnecting).toBe(true)
      expect(captureCanvasState).not.toHaveBeenCalled()

      const end = {
        blur: () => window.dispatchEvent(new Event('blur')),
        pointercancel: () => finish('pointercancel'),
        pointerup: () => finish('pointerup'),
      }
      end[ending]()
      expect(captureCanvasState).toHaveBeenCalledTimes(1)
      finish('pointerup')
      expect(captureCanvasState).toHaveBeenCalledTimes(1)
    },
  )

  it.for(['blur', 'pointerup'] as const)(
    'waits for %s before capturing overlapping input disconnects',
    (ending) => {
      const f = createFixture()
      const captureCanvasState = vi.fn()
      useWorkflowStore().activeWorkflow = fromPartial<LoadedComfyWorkflow>({
        changeTracker: { captureCanvasState },
      })
      const modifiers = { ctrlKey: true, altKey: true }
      f.slot(f.target, 'input').drag(1, modifiers)
      f.slot(f.otherTarget, 'input').down(2, modifiers)
      expect(f.graph.getLink(f.link.id)).toBeUndefined()
      expect(f.graph.getLink(f.otherLink.id)).toBeUndefined()
      expect(captureCanvasState).not.toHaveBeenCalled()

      const end = {
        blur: () => window.dispatchEvent(new Event('blur')),
        pointerup: () => finish('pointerup'),
      }
      end[ending]()
      expect(captureCanvasState).toHaveBeenCalledTimes(1)
    },
  )

  it('does not capture a disconnected input into another workflow on blur', () => {
    const f = createFixture()
    const captureCanvasState = vi.fn()
    const store = useWorkflowStore()
    store.activeWorkflow = fromPartial<LoadedComfyWorkflow>({
      changeTracker: { captureCanvasState },
    })
    f.slot(f.target, 'input').drag(1, { ctrlKey: true, altKey: true })
    expect(f.graph.getLink(f.link.id)).toBeUndefined()
    store.activeWorkflow = fromPartial<LoadedComfyWorkflow>({
      changeTracker: { captureCanvasState },
    })
    window.dispatchEvent(new Event('blur'))
    expect(captureCanvasState).not.toHaveBeenCalled()
  })

  it('captures a second workflow disconnect before the old slot scope closes', () => {
    const f = createFixture()
    const store = useWorkflowStore()
    const oldCapture = vi.fn()
    store.activeWorkflow = fromPartial<LoadedComfyWorkflow>({
      changeTracker: { captureCanvasState: oldCapture },
    })
    const modifiers = { ctrlKey: true, altKey: true }
    f.slot(f.target, 'input').drag(1, modifiers)

    const graph = new LGraph()
    const source = new LGraphNode('Source')
    const target = new LGraphNode('Target')
    source.addOutput('out', 'MODEL')
    target.addInput('in', 'MODEL')
    graph.add(source)
    graph.add(target)
    const link = createTestLink(graph, source, 0, target, 0)
    f.canvas.setGraph(graph)
    const captureCanvasState = vi.fn()
    store.activeWorkflow = fromPartial<LoadedComfyWorkflow>({
      changeTracker: { captureCanvasState },
    })
    f.slot(target, 'input').down(2, modifiers)
    window.dispatchEvent(new Event('blur'))
    expect(graph.getLink(link.id)).toBeUndefined()
    expect(oldCapture).not.toHaveBeenCalled()
    expect(captureCanvasState).toHaveBeenCalledTimes(1)
  })

  it('allows an input disconnect on retry after another pending press ends', () => {
    const f = createFixture()
    f.slot(f.source).down(1)
    const input = f.slot(f.otherTarget, 'input')
    const modifiers = { ctrlKey: true, altKey: true }
    input.drag(2, modifiers)
    window.dispatchEvent(new Event('blur'))
    expect(f.graph.getLink(f.otherLink.id)).toBe(f.otherLink)
    input.down(3, modifiers)
    expect(f.graph.getLink(f.otherLink.id)).toBeUndefined()
  })

  it('disconnects a different output without taking over a pending press', () => {
    const f = createFixture()
    f.slot(f.source).down(1)
    f.slot(f.otherSource).down(2, { ctrlKey: true, altKey: true })
    expect(f.graph.getLink(f.otherLink.id)).toBeUndefined()
    expect(f.canvas.linkConnector.isConnecting).toBe(false)

    movePointer(1)
    expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(true)
    window.dispatchEvent(new Event('blur'))
    expect(f.canvas.linkConnector.isConnecting).toBe(false)
    expect(f.graph.getLink(f.link.id)).toBe(f.link)
  })

  it('does not retain a reveal when an extension cancels the drag start', () => {
    const f = createFixture()
    f.canvas.linkConnector.events.addEventListener(
      'before-move-input',
      (event) => event.preventDefault(),
      { once: true },
    )
    const slot = f.slot(f.target, 'input')
    slot.revealLinks()
    slot.drag()
    slot.unrevealLinks()

    expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(false)
  })

  it('clears the drag reveal when the connector resets before release', async () => {
    const f = createFixture()
    f.slot(f.source).drag()
    f.canvas.linkConnector.reset()
    await Promise.resolve()

    expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(false)
  })

  it('keeps the drag reveal when an extension cancels the connector reset', async () => {
    const f = createFixture()
    f.slot(f.source).drag()
    f.canvas.linkConnector.events.addEventListener(
      'reset',
      (event) => event.preventDefault(),
      { once: true },
    )
    f.canvas.linkConnector.reset()
    await Promise.resolve()

    expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(true)
  })

  it.for(['touch', 'pen'])(
    'ignores a secondary %s press before a primary drag',
    (pointerType) => {
      const f = createFixture()
      f.slot(f.source).down(2, { pointerType, isPrimary: false })
      f.slot(f.otherSource).drag(1, { pointerType, isPrimary: true })
      const source = f.canvas.linkConnector.renderLinks.at(0)?.node
      window.dispatchEvent(new Event('blur'))
      expect(source).toBe(f.otherSource)
    },
  )

  it('keeps a touch drop available while node search is opening', async () => {
    const f = createFixture()
    const connector = f.canvas.linkConnector
    f.slot(f.source).drag(1, { pointerType: 'touch', isPrimary: true })
    await nextTick()
    const link = connector.renderLinks.at(0)
    assert.exists(link)
    vi.mocked(document.elementFromPoint).mockReturnValue(f.canvas.canvas)
    connector.events.addEventListener(
      'dropped-on-canvas',
      (event) => {
        event.preventDefault()
        connector.events.addEventListener(
          'reset',
          (reset) => reset.preventDefault(),
          { once: true },
        )
      },
      { once: true },
    )
    window.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 400,
        clientY: 300,
      }),
    )
    expect(connector.renderLinks.at(0)).toBe(link)

    f.slot(f.otherSource).down(2)
    window.dispatchEvent(new Event('blur'))
    expect(connector.renderLinks.at(0)).toBe(link)
  })

  it('recovers on the first drag after a second pointer and a vetoed blur', async () => {
    const f = createFixture()
    const connector = f.canvas.linkConnector
    f.slot(f.source).drag(1)
    const other = f.slot(f.otherSource)
    other.drag(2)
    await nextTick()
    const veto = (event: Event) => event.preventDefault()
    connector.events.addEventListener('reset', veto)
    window.dispatchEvent(new Event('blur'))
    connector.events.removeEventListener('reset', veto)

    other.drag(3)
    expect(isLinkRevealed(f.graphScope.rootGraphId, f.otherLink.id)).toBe(true)
  })

  it.for([
    { type: 'input', resets: 2 },
    { type: 'output', resets: 1 },
  ] as const)(
    'allows an independent $type disconnect despite a vetoed reset',
    async ({ type, resets }) => {
      const f = createFixture()
      const connector = f.canvas.linkConnector
      f.slot(f.source).drag()
      await nextTick()
      const interrupted = connector.renderLinks.at(0)
      assert.exists(interrupted)
      const veto = vi.fn((event: Event) => event.preventDefault())
      connector.events.addEventListener('reset', veto)
      onTestFinished(() => connector.events.removeEventListener('reset', veto))
      window.dispatchEvent(new Event('blur'))

      const node = { input: f.otherTarget, output: f.otherSource }[type]
      f.slot(node, type).down(2, { ctrlKey: true, altKey: true })

      expect(f.graph.getLink(f.otherLink.id)).toBeUndefined()
      expect(connector.renderLinks.at(0)).toBe(interrupted)
      expect(veto).toHaveBeenCalledTimes(resets)

      connector.events.removeEventListener('reset', veto)
      f.slot(f.source).drag(3)
      expect(connector.isConnecting).toBe(true)
      expect(connector.renderLinks.at(0)).not.toBe(interrupted)
      expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(true)
    },
  )

  it('respects a repeated reset veto until the extension releases the link', async () => {
    const f = createFixture()
    const connector = f.canvas.linkConnector
    f.slot(f.source).drag()
    await nextTick()
    const veto = (event: Event) => event.preventDefault()
    connector.events.addEventListener('reset', veto)
    window.dispatchEvent(new Event('blur'))

    const next = f.slot(f.otherSource)
    next.drag()
    expect(connector.isConnecting).toBe(true)
    expect(useSlotLinkDragUIState().state.active).toBe(false)

    connector.events.removeEventListener('reset', veto)
    next.drag()
    expect(isLinkRevealed(f.graphScope.rootGraphId, f.otherLink.id)).toBe(true)
  })

  it('clears the drag reveal when the graph is reset', () => {
    const f = createFixture()
    f.slot(f.source).drag()
    expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(true)
    f.canvas.setGraph(f.graph)

    expect(isLinkRevealed(f.graphScope.rootGraphId, f.link.id)).toBe(false)
  })
})
