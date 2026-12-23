import type { CompassCorners } from '@comfyorg/shared-frontend-utils/geometry'
import type { MockInstance } from 'vitest'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { MIN_NODE_WIDTH } from '@/renderer/core/layout/transform/graphRenderTransform'

import { useNodeResize } from './useNodeResize'
import type { ResizeCallbackPayload } from './useNodeResize'

type ResizeCallback = (
  payload: ResizeCallbackPayload,
  element: HTMLElement,
) => void

vi.mock(import('@/renderer/core/layout/transform/useTransformState'))

const snapState = vi.hoisted(() => ({
  shouldSnap: false,
  gridSize: 0,
}))

vi.mock<unknown>(
  import('@/renderer/extensions/vueNodes/composables/useNodeSnap'),
  () => ({
    useNodeSnap: () => ({
      shouldSnap: vi.fn(() => snapState.shouldSnap),
      gridSize: {
        get value() {
          return snapState.gridSize
        },
      },
    }),
  }),
)

vi.mock(
  import('@/renderer/extensions/vueNodes/composables/useShiftKeySync'),
  async () => {
    const { shallowRef } = await import('vue')
    return {
      useShiftKeySync: () => ({
        trackShiftKey: vi.fn(() => vi.fn()),
        isShiftHeld: shallowRef(false),
      }),
    }
  },
)

vi.mock<unknown>(import('@/renderer/core/layout/store/layoutStore'), () => ({
  layoutStore: {
    isResizingVueNodes: { value: false },
  },
}))

function createMockNodeElement(
  width = 300,
  height = 400,
  minContentHeight = 150,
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
      toJSON: () => {},
    }
  }
  return element
}

function createMockHandle(nodeElement: HTMLElement): HTMLElement {
  const handle = document.createElement('div')
  nodeElement.appendChild(handle)
  handle.setPointerCapture = vi.fn()
  handle.releasePointerCapture = vi.fn()
  return handle
}

function createPointerEvent(
  type: string,
  overrides: Partial<PointerEvent> = {},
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
    ...overrides,
  } as Partial<PointerEvent> as PointerEvent
}

function startResizeAt(
  startResize: ReturnType<typeof useNodeResize>['startResize'],
  handle: HTMLElement,
  corner: CompassCorners,
  clientX = 500,
  clientY = 500,
  options: Pick<
    Parameters<ReturnType<typeof useNodeResize>['startResize']>[2],
    'fit' | 'clickTolerance'
  > = {},
) {
  const downEvent = createPointerEvent('pointerdown', {
    currentTarget: handle,
    clientX,
    clientY,
  })
  assert.exists(handle.parentElement)
  startResize(downEvent, corner, {
    element: handle.parentElement,
    position: { x: 100, y: 200 },
    ...options,
  })
}

function simulateMove(
  deltaX: number,
  deltaY: number,
  startX = 500,
  startY = 500,
) {
  const moveEvent = createPointerEvent('pointermove', {
    clientX: startX + deltaX,
    clientY: startY + deltaY,
  })
  window.dispatchEvent(new PointerEvent('pointermove', moveEvent))
}

describe('useNodeResize', () => {
  let callback: ResizeCallback & MockInstance<ResizeCallback>
  let nodeElement: HTMLElement
  let handle: HTMLElement

  afterEach(() => {
    window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 }))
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
      corner: CompassCorners,
    ) => void
  }

  it('leaves click drift unchanged, then resizes from the original press and stays latched', () => {
    const { startResize, isResizing } = useNodeResize(callback)
    startResizeAt(startResize, handle, 'NW', 500, 500, { clickTolerance: 6 })

    simulateMove(6, 0)
    expect(isResizing.value).toBe(false)
    expect(callback).not.toHaveBeenCalled()

    simulateMove(-7, 0)
    expect(isResizing.value).toBe(true)
    expect(callback.mock.lastCall?.[0]).toEqual({
      size: { width: 307, height: 400 },
      position: { x: 93, y: 200 },
    })

    simulateMove(0, 0)
    expect(isResizing.value).toBe(true)
    expect(callback.mock.lastCall?.[0]).toEqual({
      size: { width: 300, height: 400 },
      position: { x: 100, y: 200 },
    })
  })

  it.for(['pointerup', 'pointercancel', 'lostpointercapture'])(
    'abandons a pending resize on %s',
    (type) => {
      const { startResize, isResizing } = useNodeResize(callback)
      startResizeAt(startResize, handle, 'NW', 500, 500, { clickTolerance: 6 })
      handle.dispatchEvent(
        new PointerEvent(type, { pointerId: 1, bubbles: true }),
      )
      window.dispatchEvent(new PointerEvent(type, { pointerId: 1 }))

      simulateMove(-30, -20)
      expect(isResizing.value).toBe(false)
      expect(callback).not.toHaveBeenCalled()
    },
  )

  describe('SE corner (default)', () => {
    it('resizes with a one-pixel drag from a dedicated grip', () => {
      startResizeAt(getStartResize(), handle, 'SE')
      simulateMove(1, 0)

      expect(callback.mock.lastCall?.[0].size).toEqual({
        width: 301,
        height: 400,
      })
    })

    it('increases size when dragging right and down', () => {
      startResizeAt(getStartResize(), handle, 'SE')
      simulateMove(50, 30)

      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          size: { width: 350, height: 430 },
        }),
        nodeElement,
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
    it('applies a fitted size from the drag start and keeps the bottom-right corner fixed', () => {
      const fit = vi.fn(() => ({ width: 360, height: 180 }))
      startResizeAt(getStartResize(), handle, 'NW', 500, 500, { fit })
      simulateMove(-50, -30)

      expect(fit).toHaveBeenCalledWith(
        expect.objectContaining({ width: 350, height: 430 }),
        { width: 300, height: 400 },
      )
      const payload: ResizeCallbackPayload = callback.mock.calls[0][0]
      expect(payload.size).toEqual({ width: 360, height: 180 })
      expect(payload.position).toEqual({ x: 40, y: 420 })
    })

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
      getMinContentHeight: () => number,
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
          toJSON: () => {},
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
        startResize,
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
        startResize,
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
        startResize,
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
          new PointerEvent('pointerup', createPointerEvent('pointerup')),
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
        window.dispatchEvent(new PointerEvent('pointerup', upEvent)),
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
          element.style.getPropertyValue('--node-width'),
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
})
