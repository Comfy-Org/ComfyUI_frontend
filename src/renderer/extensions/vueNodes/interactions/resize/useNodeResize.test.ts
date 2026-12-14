import type { MockInstance } from 'vitest'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import type { CompassCorners } from '@comfyorg/shared-frontend-utils/geometry'
import { CanvasPointer } from '@/lib/litegraph/src/CanvasPointer'
import { MIN_NODE_WIDTH } from '@/renderer/core/layout/transform/graphRenderTransform'

import { useNodeResize } from './useNodeResize'
import type { ResizeCallbackPayload } from './useNodeResize'

type ResizeCallback = (
  payload: ResizeCallbackPayload,
  element: HTMLElement
) => void

vi.mock(import('@/renderer/core/layout/transform/useTransformState'))

const snapState = vi.hoisted(() => ({
  shouldSnap: false,
  gridSize: 0
}))

vi.mock<unknown>(
  import('@/renderer/extensions/vueNodes/composables/useNodeSnap'),
  () => ({
    useNodeSnap: () => ({
      shouldSnap: vi.fn(() => snapState.shouldSnap),
      gridSize: {
        get value() {
          return snapState.gridSize
        }
      }
    })
  })
)

vi.mock(
  import('@/renderer/extensions/vueNodes/composables/useShiftKeySync'),
  async () => {
    const { shallowRef } = await import('vue')
    return {
      useShiftKeySync: () => ({
        trackShiftKey: vi.fn(() => vi.fn()),
        isShiftHeld: shallowRef(false)
      })
    }
  }
)

vi.mock<unknown>(import('@/renderer/core/layout/store/layoutStore'), () => ({
  layoutStore: {
    isResizingVueNodes: { value: false }
  }
}))

function createMockNodeElement(
  width = 300,
  height = 400,
  minContentHeight = 150
): HTMLElement {
  const element = document.createElement('div')
  element.style.setProperty('--min-node-width', `${MIN_NODE_WIDTH}px`)
  element.getBoundingClientRect = () => {
    const nodeHeight = element.style.getPropertyValue('--node-height')
    const h = nodeHeight === '0px' ? minContentHeight : height
    return {
      width,
      height: h,
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: width,
      bottom: h,
      toJSON: () => {}
    }
  }
  return element
}

function createMockHandle(nodeElement: HTMLElement): HTMLElement {
  const handle = document.createElement('div')
  nodeElement.appendChild(handle)
  handle.setPointerCapture = vi.fn()
  handle.hasPointerCapture = vi.fn(() => true)
  handle.releasePointerCapture = vi.fn()
  return handle
}

function createPointerEvent(
  type: string,
  overrides: Partial<PointerEvent> = {}
): PointerEvent {
  return {
    type,
    clientX: 0,
    clientY: 0,
    pointerId: 1,
    shiftKey: false,
    currentTarget: null,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...overrides
  } as Partial<PointerEvent> as PointerEvent
}

function startResizeAt(
  startResize: ReturnType<typeof useNodeResize>['startResize'],
  handle: HTMLElement,
  corner: CompassCorners,
  clientX = 500,
  clientY = 500
) {
  const downEvent = createPointerEvent('pointerdown', {
    currentTarget: handle,
    clientX,
    clientY
  })
  assert.exists(handle.parentElement)
  startResize(downEvent, corner, {
    element: handle.parentElement,
    position: { x: 100, y: 200 }
  })
}

function simulateMove(
  deltaX: number,
  deltaY: number,
  startX = 500,
  startY = 500
) {
  const moveEvent = createPointerEvent('pointermove', {
    clientX: startX + deltaX,
    clientY: startY + deltaY
  })
  window.dispatchEvent(new PointerEvent('pointermove', moveEvent))
}

describe('useNodeResize', () => {
  let callback: ResizeCallback & MockInstance<ResizeCallback>
  let nodeElement: HTMLElement
  let handle: HTMLElement

  afterEach(() => {
    window.dispatchEvent(new PointerEvent('pointercancel'))
  })

  beforeEach(() => {
    snapState.shouldSnap = false
    snapState.gridSize = 0

    callback = vi.fn<ResizeCallback>()
    nodeElement = createMockNodeElement()
    handle = createMockHandle(nodeElement)

    const { startResize } = useNodeResize(callback)

    // Store startResize for access in tests
    ;(globalThis as Record<string, unknown>).__testStartResize = startResize
  })

  function getStartResize() {
    return (globalThis as Record<string, unknown>).__testStartResize as (
      event: PointerEvent,
      corner: CompassCorners
    ) => void
  }

  describe('SE corner (default)', () => {
    it('increases size when dragging right and down', () => {
      startResizeAt(getStartResize(), handle, 'SE')
      simulateMove(50, 30)

      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          size: { width: 350, height: 430 }
        }),
        nodeElement
      )
    })

    it('does not include position in payload', () => {
      startResizeAt(getStartResize(), handle, 'SE')
      simulateMove(50, 30)

      const payload: ResizeCallbackPayload = callback.mock.calls[0][0]
      expect(payload.position).toBeUndefined()
    })

    it('clamps width to minimum', () => {
      startResizeAt(getStartResize(), handle, 'SE')
      simulateMove(-200, 0)

      const payload: ResizeCallbackPayload = callback.mock.calls[0][0]
      expect(payload.size.width).toBe(MIN_NODE_WIDTH)
    })
  })

  describe('NE corner', () => {
    it('increases width right, decreases height upward, shifts y position', () => {
      startResizeAt(getStartResize(), handle, 'NE')
      simulateMove(50, -30)

      const payload: ResizeCallbackPayload = callback.mock.calls[0][0]
      expect(payload.size).toEqual({ width: 350, height: 430 })
      expect(payload.position).toEqual({ x: 100, y: 170 })
    })

    it('clamps height to content minimum and fixes bottom edge', () => {
      startResizeAt(getStartResize(), handle, 'NE')
      simulateMove(0, 500)

      const payload: ResizeCallbackPayload = callback.mock.calls[0][0]
      // minContentHeight = 150, so height clamps to 150
      expect(payload.size.height).toBe(150)
      // y = startY + startHeight - minContentHeight = 200 + 400 - 150 = 450
      expect(payload.position!.y).toBe(450)
    })
  })

  describe('SW corner', () => {
    it('decreases width leftward, increases height downward, shifts x position', () => {
      startResizeAt(getStartResize(), handle, 'SW')
      simulateMove(-50, 30)

      const payload: ResizeCallbackPayload = callback.mock.calls[0][0]
      expect(payload.size).toEqual({ width: 350, height: 430 })
      expect(payload.position).toEqual({ x: 50, y: 200 })
    })

    it('clamps width to minimum and fixes right edge', () => {
      startResizeAt(getStartResize(), handle, 'SW')
      simulateMove(200, 0)

      const payload: ResizeCallbackPayload = callback.mock.calls[0][0]
      expect(payload.size.width).toBe(MIN_NODE_WIDTH)
      // x = startX + startWidth - minWidth = 100 + 300 - MIN_NODE_WIDTH
      expect(payload.position!.x).toBe(100 + 300 - MIN_NODE_WIDTH)
    })
  })

  describe('NW corner', () => {
    it('decreases width leftward, decreases height upward, shifts both x and y', () => {
      startResizeAt(getStartResize(), handle, 'NW')
      simulateMove(-50, -30)

      const payload: ResizeCallbackPayload = callback.mock.calls[0][0]
      expect(payload.size).toEqual({ width: 350, height: 430 })
      expect(payload.position).toEqual({ x: 50, y: 170 })
    })

    it('clamps width to minimum and fixes right edge', () => {
      startResizeAt(getStartResize(), handle, 'NW')
      simulateMove(200, 0)

      const payload: ResizeCallbackPayload = callback.mock.calls[0][0]
      expect(payload.size.width).toBe(MIN_NODE_WIDTH)
      // x = startX + startWidth - minWidth = 100 + 300 - MIN_NODE_WIDTH
      expect(payload.position!.x).toBe(100 + 300 - MIN_NODE_WIDTH)
    })

    it('clamps height to content minimum and fixes bottom edge', () => {
      startResizeAt(getStartResize(), handle, 'NW')
      simulateMove(0, 500)

      const payload: ResizeCallbackPayload = callback.mock.calls[0][0]
      // minContentHeight = 150, so height clamps to 150
      expect(payload.size.height).toBe(150)
      // y = startY + startHeight - minContentHeight = 200 + 400 - 150 = 450
      expect(payload.position!.y).toBe(450)
    })
  })

  describe('dynamic content height (re-measured per move)', () => {
    function makeReflowingElement(
      width: number,
      height: number,
      getMinContentHeight: () => number
    ): HTMLElement {
      const element = document.createElement('div')
      element.style.setProperty('--min-node-width', `${MIN_NODE_WIDTH}px`)
      element.getBoundingClientRect = () => {
        const nodeHeight = element.style.getPropertyValue('--node-height')
        const h = nodeHeight === '0px' ? getMinContentHeight() : height
        return {
          width,
          height: h,
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: width,
          bottom: h,
          toJSON: () => {}
        }
      }
      return element
    }

    async function setupDynamic(getMinContentHeight: () => number) {
      vi.clearAllMocks()
      const cb = vi.fn<ResizeCallback>()
      const el = makeReflowingElement(300, 400, getMinContentHeight)
      const h = createMockHandle(el)
      const { startResize } = useNodeResize(cb)
      return { cb, el, handle: h, startResize }
    }

    it('uses the latest measured content height when content reflows taller', async () => {
      let currentMinHeight = 150
      const {
        cb,
        handle: h,
        startResize
      } = await setupDynamic(() => currentMinHeight)

      startResizeAt(startResize, h, 'SE')

      // First move: clamp uses initial minContentHeight = 150
      simulateMove(0, -300)
      const firstPayload = cb.mock.calls.at(-1)![0]
      expect(firstPayload.size.height).toBe(150)

      // Content reflows taller (e.g. painter switches to compact layout)
      currentMinHeight = 280

      // Second move at the same position must reflect the new minimum,
      // not the value captured at drag start.
      simulateMove(0, -300)
      const secondPayload = cb.mock.calls.at(-1)![0]
      expect(secondPayload.size.height).toBe(280)
    })

    it('also re-measures for N corners and updates the y-position clamp', async () => {
      let currentMinHeight = 150
      const {
        cb,
        handle: h,
        startResize
      } = await setupDynamic(() => currentMinHeight)

      startResizeAt(startResize, h, 'NW')

      simulateMove(0, 500)
      const firstPayload = cb.mock.calls.at(-1)![0]
      expect(firstPayload.size.height).toBe(150)
      expect(firstPayload.position!.y).toBe(450) // 200 + 400 - 150

      currentMinHeight = 220

      simulateMove(0, 500)
      const secondPayload = cb.mock.calls.at(-1)![0]
      expect(secondPayload.size.height).toBe(220)
      expect(secondPayload.position!.y).toBe(380) // 200 + 400 - 220
    })

    it('stops responding to pointermove after pointerup', async () => {
      const currentMinHeight = 150
      const {
        cb,
        handle: h,
        startResize
      } = await setupDynamic(() => currentMinHeight)

      startResizeAt(startResize, h, 'SE')
      simulateMove(20, 20)
      const callsBeforeUp = cb.mock.calls.length

      const upEvent = createPointerEvent('pointerup', { pointerId: 1 })
      window.dispatchEvent(new PointerEvent('pointerup', upEvent))

      // Subsequent moves should be ignored after cleanup
      simulateMove(40, 40)
      expect(cb.mock.calls.length).toBe(callsBeforeUp)
    })

    it('ends the previous resize when a second one starts before pointerup', async () => {
      const { cb, handle: h, startResize } = await setupDynamic(() => 150)
      function release() {
        return window.dispatchEvent(
          new PointerEvent('pointerup', createPointerEvent('pointerup'))
        )
      }

      startResizeAt(startResize, h, 'SE')
      startResizeAt(startResize, h, 'SE')
      release()
      release()

      startResizeAt(startResize, h, 'SE')
      simulateMove(20, 20)
      expect(cb).toHaveBeenCalledTimes(1)
    })

    it('handles releasePointerCapture throwing without breaking cleanup', async () => {
      const { cb, el, handle: h, startResize } = await setupDynamic(() => 150)
      h.releasePointerCapture = vi.fn(() => {
        throw new Error('already released')
      })

      startResizeAt(startResize, h, 'SE')
      simulateMove(10, 10)

      const upEvent = createPointerEvent('pointerup', { pointerId: 1 })
      expect(() =>
        window.dispatchEvent(new PointerEvent('pointerup', upEvent))
      ).not.toThrow()

      // Further moves are ignored — cleanup still ran.
      const callsAfterUp = cb.mock.calls.length
      simulateMove(50, 50)
      expect(cb.mock.calls.length).toBe(callsAfterUp)
      expect(el).toBeDefined()
    })

    it('rounds the size up to the grid on SE', async () => {
      snapState.shouldSnap = true
      snapState.gridSize = 10

      const { cb, handle: h, startResize } = await setupDynamic(() => 50)
      startResizeAt(startResize, h, 'SE')
      simulateMove(53, 27)

      const payload = cb.mock.calls.at(-1)![0]
      expect(payload.size).toEqual({ width: 360, height: 430 })
      expect(payload.position).toBeUndefined()
    })

    it('snaps the dragged corner to the grid on NW and keeps the opposite corner', async () => {
      snapState.shouldSnap = true
      snapState.gridSize = 10

      const { cb, handle: h, startResize } = await setupDynamic(() => 50)
      startResizeAt(startResize, h, 'NW')
      simulateMove(-53, -27)

      const payload = cb.mock.calls.at(-1)![0]
      expect(payload.position).toEqual({ x: 50, y: 170 })
      expect(payload.size).toEqual({ width: 350, height: 430 })
    })

    it('measures the minimum height at the candidate width, not the applied one', async () => {
      const element = document.createElement('div')
      element.style.setProperty('--min-node-width', `${MIN_NODE_WIDTH}px`)
      element.getBoundingClientRect = () => {
        const probing =
          element.style.getPropertyValue('--node-height') === '0px'
        const probedWidth = parseFloat(
          element.style.getPropertyValue('--node-width')
        )
        return probing
          ? new DOMRect(0, 0, probedWidth, probedWidth)
          : new DOMRect(0, 0, 300, 400)
      }
      const cb = vi.fn<ResizeCallback>()
      const h = createMockHandle(element)
      const { startResize } = useNodeResize(cb)
      element.style.setProperty('--node-width', '400px')
      startResizeAt(startResize, h, 'SE')

      simulateMove(-60, -300)

      expect(cb.mock.lastCall?.[0].size).toEqual({ width: 240, height: 240 })
    })
  })

  describe('a press that may be a click', () => {
    const press = { pointerId: 1, clientX: 500, clientY: 500 }

    function pressAt(
      pressResize: ReturnType<typeof useNodeResize>['pressResize'],
      onClick: () => void
    ) {
      pressResize(
        createPointerEvent('pointerdown', {
          ...press,
          button: 0,
          timeStamp: 0,
          currentTarget: handle
        }),
        'NW',
        { element: nodeElement, position: { x: 100, y: 200 } },
        onClick
      )
    }

    function pointer(type: string, init: PointerEventInit = {}) {
      window.dispatchEvent(new PointerEvent(type, { ...press, ...init }))
    }

    it('takes pointer capture and clicks instead of resizing when released within the click drift', () => {
      const { pressResize } = useNodeResize(callback)
      const onClick = vi.fn()
      pressAt(pressResize, onClick)

      const within = { clientX: 500 + CanvasPointer.maxClickDrift }
      pointer('pointermove', within)
      pointer('pointerup', within)

      expect(handle.setPointerCapture).toHaveBeenCalledWith(1)
      expect(callback).not.toHaveBeenCalled()
      expect(onClick).toHaveBeenCalledOnce()
    })

    it('ends the press on release, so a later release does not click again', () => {
      const { pressResize } = useNodeResize(callback)
      const onClick = vi.fn()
      pressAt(pressResize, onClick)

      pointer('pointerup')
      pointer('pointerup')

      expect(onClick).toHaveBeenCalledOnce()
      expect(handle.releasePointerCapture).toHaveBeenCalledWith(1)
    })

    it('resizes from the press point once dragged past the click drift, without clicking', () => {
      const { pressResize } = useNodeResize(callback)
      const onClick = vi.fn()
      pressAt(pressResize, onClick)

      const dragged = { clientX: 450, clientY: 470 }
      pointer('pointermove', dragged)
      pointer('pointerup', dragged)

      expect(callback).toHaveBeenCalledWith(
        { size: { width: 350, height: 430 }, position: { x: 50, y: 170 } },
        nodeElement
      )
      expect(onClick).not.toHaveBeenCalled()
    })

    it('resizes once and ends, rather than clicks, when released past the click drift without a move', () => {
      const { pressResize } = useNodeResize(callback)
      const onClick = vi.fn()
      pressAt(pressResize, onClick)

      pointer('pointerup', { clientX: 450, clientY: 470 })
      pointer('pointermove', { clientX: 300, clientY: 300 })

      expect(onClick).not.toHaveBeenCalled()
      expect(callback).toHaveBeenCalledWith(
        { size: { width: 350, height: 430 }, position: { x: 50, y: 170 } },
        nodeElement
      )
      expect(callback).toHaveBeenCalledOnce()
    })

    it('ignores other pointers while the press is held', () => {
      const { pressResize } = useNodeResize(callback)
      const onClick = vi.fn()
      pressAt(pressResize, onClick)

      const other = { pointerId: 2 }
      pointer('pointermove', { ...other, clientX: 400 })
      handle.dispatchEvent(new PointerEvent('lostpointercapture', other))
      pointer('pointerup', other)
      pointer('pointerup')

      expect(callback).not.toHaveBeenCalled()
      expect(onClick).toHaveBeenCalledOnce()
    })

    it('ends a pending press when its owner is disposed', () => {
      const scope = effectScope()
      const resize = scope.run(() => useNodeResize(callback))
      assert.exists(resize)
      const onClick = vi.fn()
      pressAt(resize.pressResize, onClick)

      scope.stop()
      pointer('pointerup')

      expect(onClick).not.toHaveBeenCalled()
    })

    it('neither resizes nor clicks when the pointer is cancelled', () => {
      const { pressResize } = useNodeResize(callback)
      const onClick = vi.fn()
      pressAt(pressResize, onClick)

      pointer('pointercancel')
      pointer('pointermove', { clientX: 450 })
      pointer('pointerup')

      expect(callback).not.toHaveBeenCalled()
      expect(onClick).not.toHaveBeenCalled()
      expect(handle.releasePointerCapture).toHaveBeenCalledWith(1)
    })

    it('neither resizes nor clicks after losing pointer capture', () => {
      const { pressResize } = useNodeResize(callback)
      const onClick = vi.fn()
      pressAt(pressResize, onClick)

      handle.dispatchEvent(new PointerEvent('lostpointercapture', press))
      pointer('pointermove', { clientX: 450 })
      pointer('pointerup')

      expect(callback).not.toHaveBeenCalled()
      expect(onClick).not.toHaveBeenCalled()
    })

    it('drops a pending press when a new press begins', () => {
      const { pressResize } = useNodeResize(callback)
      const first = vi.fn()
      const second = vi.fn()
      pressAt(pressResize, first)
      pressAt(pressResize, second)

      pointer('pointerup')

      expect(first).not.toHaveBeenCalled()
      expect(second).toHaveBeenCalledOnce()
    })
  })
})
