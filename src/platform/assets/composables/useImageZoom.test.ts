import { useElementSize } from '@vueuse/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { useImageZoom } from '@/platform/assets/composables/useImageZoom'

vi.mock(import('@vueuse/core'), { spy: true })

beforeEach(() => {
  vi.mocked(useElementSize).mockReturnValue({
    width: ref(800),
    height: ref(600),
    stop: () => {}
  })
})

function zoomOn(width: number, height: number, enabled = true) {
  const viewport = ref(document.createElement('div'))
  return useImageZoom(viewport, ref({ width, height }), ref(enabled))
}

function wheel(deltaY: number, at: { clientX: number; clientY: number }) {
  const event = new WheelEvent('wheel', { deltaY, cancelable: true })
  // happy-dom drops the pointer position from a WheelEvent's init.
  Object.defineProperties(event, {
    clientX: { value: at.clientX },
    clientY: { value: at.clientY }
  })
  return event
}

describe('useImageZoom', () => {
  it('fits a larger image inside the viewport, centred', () => {
    const zoom = zoomOn(1600, 600)

    expect(zoom.view.value).toEqual({ scale: 0.5, x: 0, y: 150 })
    expect(zoom.fitted.value).toBe(true)
    expect(zoom.canPan.value).toBe(false)
  })

  it('shows a smaller image at its own size instead of enlarging it', () => {
    const zoom = zoomOn(400, 200)

    expect(zoom.view.value).toEqual({ scale: 1, x: 200, y: 200 })
  })

  it('has no view while zoom is off', () => {
    const zoom = zoomOn(1600, 600, false)

    expect(zoom.view.value).toBeNull()
    expect(zoom.onKey('+')).toBe(false)
  })

  it('zooms to a chosen level around the centre and allows panning', () => {
    const zoom = zoomOn(1600, 1200)

    zoom.zoomTo(1)

    expect(zoom.view.value).toEqual({ scale: 1, x: -400, y: -300 })
    expect(zoom.scale.value).toBe(1)
    expect(zoom.canPan.value).toBe(true)
  })

  it('keeps the point under the cursor in place when the wheel zooms', () => {
    const zoom = zoomOn(1600, 1200)
    const event = wheel(-100, { clientX: 0, clientY: 0 })

    zoom.onWheel(event)

    expect(event.defaultPrevented).toBe(true)
    expect(zoom.view.value).toMatchObject({ x: 0, y: 0 })
    expect(zoom.view.value?.scale).toBeGreaterThan(0.5)
  })

  it('returns to fit when zooming out reaches the fitted size', () => {
    const zoom = zoomOn(1600, 1200)
    zoom.onKey('+')
    expect(zoom.fitted.value).toBe(false)

    zoom.onKey('-')

    expect(zoom.fitted.value).toBe(true)
  })

  it('stops at 800%', () => {
    const zoom = zoomOn(1600, 1200)

    for (let i = 0; i < 30; i++) zoom.onKey('+')

    expect(zoom.scale.value).toBe(8)
  })

  it('drags the image, without leaving a gap at the edges', () => {
    const zoom = zoomOn(1600, 1200)
    zoom.zoomTo(1)
    const target = document.createElement('div')
    target.setPointerCapture = vi.fn()
    const down = new PointerEvent('pointerdown', {
      pointerId: 1,
      button: 0,
      clientX: 100,
      clientY: 100
    })
    Object.defineProperty(down, 'currentTarget', { value: target })

    zoom.onPointerDown(down)
    zoom.onPointerMove(
      new PointerEvent('pointermove', {
        pointerId: 1,
        buttons: 1,
        clientX: 150,
        clientY: 5000
      })
    )

    expect(zoom.dragging.value).toBe(true)
    expect(zoom.view.value).toEqual({ scale: 1, x: -350, y: 0 })

    zoom.onPointerUp(new PointerEvent('pointerup', { pointerId: 1 }))

    expect(zoom.dragging.value).toBe(false)
  })

  it('stays fitted on a wheel event that does not scroll vertically', () => {
    const zoom = zoomOn(1600, 1200)

    zoom.onWheel(wheel(0, { clientX: 0, clientY: 0 }))

    expect(zoom.fitted.value).toBe(true)
  })

  it('keeps following the first pointer when a second one touches down', () => {
    const zoom = zoomOn(1600, 1200)
    zoom.zoomTo(1)
    const pointerDown = (pointerId: number) =>
      new PointerEvent('pointerdown', {
        pointerId,
        button: 0,
        clientX: 100,
        clientY: 100
      })

    zoom.onPointerDown(pointerDown(1))
    zoom.onPointerDown(pointerDown(2))
    zoom.onPointerUp(new PointerEvent('pointerup', { pointerId: 1 }))

    expect(zoom.dragging.value).toBe(false)
  })

  describe('while dragging', () => {
    function startDrag() {
      const zoom = zoomOn(1600, 1200)
      zoom.zoomTo(1)
      zoom.onPointerDown(
        new PointerEvent('pointerdown', {
          pointerId: 1,
          button: 0,
          clientX: 100,
          clientY: 100
        })
      )
      return zoom
    }

    it('ends the drag on a move with no button held, after a missed release', () => {
      const zoom = startDrag()

      zoom.onPointerMove(
        new PointerEvent('pointermove', { pointerId: 1, buttons: 0 })
      )

      expect(zoom.dragging.value).toBe(false)
    })

    it('ignores the wheel and the zoom keys', () => {
      const zoom = startDrag()

      zoom.onWheel(wheel(-100, { clientX: 0, clientY: 0 }))

      expect(zoom.onKey('+')).toBe(false)
      expect(zoom.scale.value).toBe(1)
      expect(zoom.dragging.value).toBe(true)
    })
  })

  it('does not zoom in on a zoom-out after the viewport grew past the chosen level', () => {
    const width = ref(800)
    const height = ref(600)
    vi.mocked(useElementSize).mockReturnValue({ width, height, stop: () => {} })
    const zoom = zoomOn(4000, 3000)
    zoom.zoomTo(0.25)
    width.value = 4000
    height.value = 3000

    zoom.onWheel(wheel(100, { clientX: 0, clientY: 0 }))

    expect(zoom.scale.value).toBeLessThanOrEqual(0.25)
  })

  it('zooms by a full step for a wheel that reports whole pages', () => {
    const zoom = zoomOn(1600, 1200)
    const event = new WheelEvent('wheel', {
      deltaY: -1,
      deltaMode: WheelEvent.DOM_DELTA_PAGE
    })

    zoom.onWheel(event)

    expect(zoom.scale.value).toBeCloseTo(0.5 * Math.exp(0.3))
  })

  it('limits how far one wheel event zooms', () => {
    const zoom = zoomOn(1600, 1200)

    zoom.onWheel(wheel(-1000, { clientX: 0, clientY: 0 }))

    expect(zoom.scale.value).toBeCloseTo(0.5 * Math.exp(0.3))
  })

  it('toggles between fit and 100% on double click', () => {
    const zoom = zoomOn(1600, 1200)
    const click = new MouseEvent('dblclick', { clientX: 400, clientY: 300 })

    zoom.onDoubleClick(click)
    expect(zoom.scale.value).toBe(1)

    zoom.onDoubleClick(click)
    expect(zoom.fitted.value).toBe(true)
  })

  it('fits on the 0 key and ignores other keys', () => {
    const zoom = zoomOn(1600, 1200)
    zoom.zoomTo(2)

    expect(zoom.onKey('a')).toBe(false)
    expect(zoom.onKey('0')).toBe(true)
    expect(zoom.fitted.value).toBe(true)
  })

  it('forgets the zoom on reset', () => {
    const zoom = zoomOn(1600, 1200)
    zoom.zoomTo(2)

    zoom.reset()

    expect(zoom.fitted.value).toBe(true)
  })
})
