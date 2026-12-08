import { useElementSize } from '@vueuse/core'
import type { Ref } from 'vue'
import { computed, ref } from 'vue'

interface ImageSize {
  width: number
  height: number
}

interface Point {
  x: number
  y: number
}

interface ImageView {
  scale: number
  x: number
  y: number
}

interface Drag {
  pointerId: number
  from: Point
  start: ImageView
}

/** The largest zoom an image reaches, as a ratio of its own size. */
export const MAX_IMAGE_ZOOM = 8
const MIN_ZOOM = 0.5
const WHEEL_SPEED = 0.002
const PINCH_SPEED = 0.01
const KEY_FACTOR = 1.25
const WHEEL_LINE_PX = 16
const MAX_WHEEL_STEP = 0.3
const FIT_TOLERANCE = 0.001

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Zoom and pan for one image inside a viewport. `view` is where to draw the
 * image at its natural size: translate by `x`, `y`, then scale from the
 * top-left corner. Fit never enlarges an image past 100%.
 */
export function useImageZoom(
  viewport: Readonly<Ref<HTMLElement | null>>,
  natural: Readonly<Ref<ImageSize | null>>,
  enabled: Readonly<Ref<boolean>>
) {
  const { width, height } = useElementSize(viewport)
  const chosen = ref<ImageView | null>(null)
  const animate = ref(false)
  const drag = ref<Drag | null>(null)

  const ready = computed(
    () =>
      enabled.value &&
      natural.value !== null &&
      width.value > 0 &&
      height.value > 0
  )

  const fitScale = computed(() => {
    const size = natural.value
    if (!ready.value || !size) return 1
    return Math.min(1, width.value / size.width, height.value / size.height)
  })

  function placed(scale: number, x: number, y: number): ImageView {
    const size = natural.value ?? { width: 0, height: 0 }
    const shownWidth = size.width * scale
    const shownHeight = size.height * scale
    return {
      scale,
      x:
        shownWidth <= width.value
          ? (width.value - shownWidth) / 2
          : clamp(x, width.value - shownWidth, 0),
      y:
        shownHeight <= height.value
          ? (height.value - shownHeight) / 2
          : clamp(y, height.value - shownHeight, 0)
    }
  }

  const view = computed<ImageView | null>(() => {
    if (!ready.value) return null
    const current = chosen.value
    return current
      ? placed(current.scale, current.x, current.y)
      : placed(fitScale.value, 0, 0)
  })

  const fitted = computed(() => chosen.value === null)
  const scale = computed(() => chosen.value?.scale ?? null)
  const dragging = computed(() => drag.value !== null)

  const canPan = computed(() => {
    const current = view.value
    const size = natural.value
    if (!current || !size) return false
    return (
      size.width * current.scale > width.value + 0.5 ||
      size.height * current.scale > height.value + 0.5
    )
  })

  function center(): Point {
    return { x: width.value / 2, y: height.value / 2 }
  }

  function pointOf(event: MouseEvent): Point {
    const box = viewport.value?.getBoundingClientRect()
    return {
      x: event.clientX - (box?.left ?? 0),
      y: event.clientY - (box?.top ?? 0)
    }
  }

  function fit(smooth = false) {
    animate.value = smooth
    chosen.value = null
    drag.value = null
  }

  function zoomTo(next: number, at: Point = center(), smooth = false) {
    const current = view.value
    if (!current) return
    const imageX = (at.x - current.x) / current.scale
    const imageY = (at.y - current.y) / current.scale
    animate.value = smooth
    chosen.value = placed(next, at.x - imageX * next, at.y - imageY * next)
    drag.value = null
  }

  function zoomBy(factor: number, at: Point = center(), smooth = false) {
    const current = view.value
    if (!current) return
    const next = current.scale * factor
    const atOrAboveFit = current.scale >= fitScale.value - FIT_TOLERANCE
    if (factor < 1 && atOrAboveFit && next <= fitScale.value + FIT_TOLERANCE) {
      fit(smooth)
      return
    }
    const floor = Math.min(fitScale.value, MIN_ZOOM, current.scale)
    zoomTo(
      clamp(next, floor, Math.max(MAX_IMAGE_ZOOM, fitScale.value)),
      at,
      smooth
    )
  }

  function pixelsPerWheelUnit(deltaMode: number) {
    if (deltaMode === WheelEvent.DOM_DELTA_LINE) return WHEEL_LINE_PX
    if (deltaMode === WheelEvent.DOM_DELTA_PAGE) return height.value
    return 1
  }

  function onWheel(event: WheelEvent) {
    if (!view.value) return
    event.preventDefault()
    if (drag.value) return
    const delta = event.deltaY * pixelsPerWheelUnit(event.deltaMode)
    if (delta === 0) return
    const isTrackpadPinch = event.ctrlKey
    const speed = isTrackpadPinch ? PINCH_SPEED : WHEEL_SPEED
    const step = clamp(-delta * speed, -MAX_WHEEL_STEP, MAX_WHEEL_STEP)
    zoomBy(Math.exp(step), pointOf(event))
  }

  function onPointerDown(event: PointerEvent) {
    const current = view.value
    if (drag.value || event.button !== 0 || !canPan.value || !current) return
    event.preventDefault()
    if (event.currentTarget instanceof Element)
      event.currentTarget.setPointerCapture(event.pointerId)
    animate.value = false
    drag.value = {
      pointerId: event.pointerId,
      from: { x: event.clientX, y: event.clientY },
      start: current
    }
  }

  function onPointerMove(event: PointerEvent) {
    const active = drag.value
    if (!active || event.pointerId !== active.pointerId) return
    if (event.buttons === 0) {
      drag.value = null
      return
    }
    chosen.value = placed(
      active.start.scale,
      active.start.x + event.clientX - active.from.x,
      active.start.y + event.clientY - active.from.y
    )
  }

  function onPointerUp(event: PointerEvent) {
    if (drag.value?.pointerId === event.pointerId) drag.value = null
  }

  function onDoubleClick(event: MouseEvent) {
    if (!view.value) return
    if (fitted.value) zoomTo(1, pointOf(event), true)
    else fit(true)
  }

  /** Returns whether the key was a zoom key. */
  function onKey(key: string): boolean {
    if (!view.value || drag.value) return false
    if (key === '+' || key === '=') zoomBy(KEY_FACTOR, center(), true)
    else if (key === '-') zoomBy(1 / KEY_FACTOR, center(), true)
    else if (key === '0') fit(true)
    else return false
    return true
  }

  function reset() {
    chosen.value = null
    drag.value = null
    animate.value = false
  }

  return {
    view,
    fitted,
    scale,
    canPan,
    dragging,
    animate,
    fit,
    zoomTo,
    reset,
    onWheel,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onDoubleClick,
    onKey
  }
}
