<script setup lang="ts">
import type { Point2D, Size2D } from '@comfyorg/shared-frontend-utils/geometry'
import type { ImageView } from '@comfyorg/shared-frontend-utils/imageViewport'
import {
  fitScale,
  fittedView,
  panBy,
  zoomAt,
} from '@comfyorg/shared-frontend-utils/imageViewport'
import { useElementSize } from '@vueuse/core'
import { computed, useTemplateRef, watch } from 'vue'

const { natural } = defineProps<{ natural: Size2D }>()
const emit = defineEmits<{ navigate: [] }>()
const view = defineModel<ImageView>('view', {
  default: () => ({ zoom: 1, x: 0, y: 0 }),
})
const viewport = defineModel<Size2D>('viewport', {
  default: () => ({ width: 0, height: 0 }),
})

const pane = useTemplateRef<HTMLElement>('pane')
const { width, height } = useElementSize(pane)

watch([width, height], ([width, height]) => {
  viewport.value = { width, height }
})

watch([() => natural, viewport], () => {
  view.value =
    view.value.zoom === 1
      ? fittedView(natural, viewport.value)
      : panBy(view.value, { x: 0, y: 0 }, natural, viewport.value)
})

const style = computed(() => ({
  width: `${natural.width}px`,
  height: `${natural.height}px`,
  transform: `translate(${view.value.x}px, ${view.value.y}px) scale(${fitScale(natural, viewport.value) * view.value.zoom})`,
  transformOrigin: '0 0',
}))

function setView(next: ImageView) {
  const previous = view.value
  if (!natural.width || !viewport.value.width || !viewport.value.height) return
  if (
    next.zoom === previous.zoom &&
    next.x === previous.x &&
    next.y === previous.y
  )
    return
  emit('navigate')
  view.value = next
}

function localPoint(event: MouseEvent): Point2D {
  const rect = pane.value?.getBoundingClientRect()
  return {
    x: event.clientX - (rect?.left ?? 0),
    y: event.clientY - (rect?.top ?? 0),
  }
}

function onWheel(event: WheelEvent) {
  const unit =
    event.deltaMode === 1
      ? 16
      : event.deltaMode === 2
        ? viewport.value.height
        : 1
  const zoom = view.value.zoom * Math.exp(-event.deltaY * unit * 0.002)
  setView(zoomAt(view.value, zoom, localPoint(event), natural, viewport.value))
}

const pointers = new Map<number, Point2D>()

function pinchSpan() {
  const [a, b] = pointers.values()
  return a && b
    ? {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      }
    : null
}

function onPointerDown(event: PointerEvent) {
  if (
    event.target instanceof Element &&
    event.target.closest('button, [role="slider"]')
  )
    return
  if ((event.button !== 0 && event.button !== 1) || pointers.size === 2) return
  pointers.set(event.pointerId, localPoint(event))
  pane.value?.setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent) {
  const previous = pointers.get(event.pointerId)
  if (!previous) return
  const before = pinchSpan()
  const next = localPoint(event)
  pointers.set(event.pointerId, next)
  const after = pinchSpan()
  if (before && after) {
    if (before.distance <= 0) return
    const zoomed = zoomAt(
      view.value,
      (view.value.zoom * after.distance) / before.distance,
      before.mid,
      natural,
      viewport.value,
    )
    setView(
      panBy(
        zoomed,
        { x: after.mid.x - before.mid.x, y: after.mid.y - before.mid.y },
        natural,
        viewport.value,
      ),
    )
    return
  }
  setView(
    panBy(
      view.value,
      { x: next.x - previous.x, y: next.y - previous.y },
      natural,
      viewport.value,
    ),
  )
}

function onPointerEnd(event: PointerEvent) {
  pointers.delete(event.pointerId)
}
</script>

<template>
  <div
    ref="pane"
    data-slot="zoom-pane"
    class="relative cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing"
    @wheel.prevent="onWheel"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerEnd"
    @pointercancel="onPointerEnd"
    @lostpointercapture="onPointerEnd"
  >
    <slot :style />
  </div>
</template>
