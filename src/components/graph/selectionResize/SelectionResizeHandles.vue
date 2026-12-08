<template>
  <div
    v-if="handles.length"
    class="pointer-events-none absolute inset-0 z-2 overflow-hidden"
  >
    <div
      v-for="handle in handles"
      :key="handle.id"
      role="button"
      data-testid="selection-resize-handle"
      :data-handle="handle.id"
      :aria-label="t(handle.i18nKey)"
      :class="
        cn(
          'group pointer-events-auto absolute flex size-4 -translate-1/2 touch-none items-center justify-center',
          handle.cursorClass
        )
      "
      :style="{ left: `${handle.left}px`, top: `${handle.top}px` }"
      @pointerdown="startDrag($event, handle)"
      @wheel="forwardEventToCanvas"
    >
      <span
        :class="
          cn(
            'rounded-full bg-smoke-400 shadow-sm ring-1 ring-background transition-transform group-hover:scale-125',
            handle.markClass
          )
        "
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { isEqual } from 'es-toolkit'
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Bounds } from '@comfyorg/shared-frontend-utils/geometry'
import { SELECTION_BOUNDS_PADDING } from '@/base/common/selectionBounds'
import { resizeHandlesFor } from '@/components/graph/selectionResize/selectionResizeHandles'
import type { ResizeHandle } from '@/components/graph/selectionResize/selectionResizeHandles'
import {
  resizableSelection,
  useSelectionResizeSession
} from '@/components/graph/selectionResize/useSelectionResizeSession'
import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { createBounds } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'

const { t } = useI18n()
const canvasStore = useCanvasStore()
const { forwardEventToCanvas } = useCanvasInteractions()
const session = useSelectionResizeSession()

const frame = shallowRef<Bounds | null>(null)

function selectionFrame(canvas: LGraphCanvas): Bounds | null {
  const movingNodes =
    !session.isResizing.value &&
    (canvas.isDragging || layoutStore.isDraggingVueNodes.value)
  if (movingNodes || !resizableSelection(canvas)) return null
  const bounds = createBounds(canvas.selectedItems, SELECTION_BOUNDS_PADDING)
  if (!bounds) return null
  const [x, y, width, height] = bounds
  const [left, top] = canvas.ds.convertOffsetToCanvas([x, y])
  const { scale } = canvas.ds
  return { x: left, y: top, width: width * scale, height: height * scale }
}

watch(
  () => canvasStore.canvas,
  (canvas, _, onCleanup) => {
    frame.value = null
    if (!canvas) return
    onCleanup(
      onCanvasFrame(canvas, 'present', () => {
        const next = selectionFrame(canvas)
        if (!isEqual(next, frame.value)) frame.value = next
      })
    )
  },
  { immediate: true }
)

const handles = computed(() => {
  const box = frame.value
  if (!box) return []
  return resizeHandlesFor(box).map((handle) => ({
    ...handle,
    left: box.x + box.width * handle.across,
    top: box.y + box.height * handle.down
  }))
})

let dragListeners: AbortController | undefined

function stopDragListeners() {
  dragListeners?.abort()
  dragListeners = undefined
}

watch(
  session.isResizing,
  (resizing) => {
    if (!resizing) stopDragListeners()
  },
  { flush: 'sync' }
)

function startDrag(event: PointerEvent, handle: ResizeHandle) {
  if (event.button !== 0) return forwardEventToCanvas(event)
  const { canvas } = canvasStore
  if (!canvas || !session.start(handle.edges)) return
  event.preventDefault()
  event.stopPropagation()
  if (event.currentTarget instanceof HTMLElement)
    event.currentTarget.setPointerCapture(event.pointerId)

  const { pointerId } = event
  const [startX, startY] = canvas.convertEventToCanvasOffset(event)
  dragListeners = new AbortController()
  const { signal } = dragListeners
  window.addEventListener(
    'pointermove',
    (moveEvent) => {
      if (moveEvent.pointerId !== pointerId) return
      const [x, y] = canvas.convertEventToCanvasOffset(moveEvent)
      session.preview({ x: x - startX, y: y - startY })
    },
    { signal }
  )
  window.addEventListener(
    'pointerup',
    (upEvent) => {
      if (upEvent.pointerId === pointerId) session.commit()
    },
    { signal, capture: true }
  )
  window.addEventListener(
    'pointercancel',
    (cancelEvent) => {
      if (cancelEvent.pointerId === pointerId) session.cancel()
    },
    { signal, capture: true }
  )
  window.addEventListener('blur', session.cancel, { signal })
  window.addEventListener(
    'keydown',
    (keyEvent) => {
      if (keyEvent.key !== 'Escape') return
      keyEvent.preventDefault()
      keyEvent.stopImmediatePropagation()
      session.cancel()
    },
    { signal, capture: true }
  )
}

onBeforeUnmount(() => {
  stopDragListeners()
  session.cancel()
})
</script>
