<template>
  <div
    v-if="handles.length"
    class="pointer-events-none absolute inset-0 overflow-hidden"
  >
    <div
      v-for="handle in handles"
      :key="handle.id"
      role="button"
      data-testid="selection-resize-handle"
      :aria-label="t(handle.i18nKey)"
      :class="
        cn('group pointer-events-auto absolute touch-none', handle.cursorClass)
      "
      :style="handle.hitAreaStyle"
      @pointerdown="startDrag($event, handle.edges)"
      @contextmenu.prevent
      @wheel="forwardEventToCanvas"
    >
      <span
        data-testid="selection-resize-handle-mark"
        :class="
          cn(
            'pointer-events-none absolute -translate-1/2 rounded-full bg-smoke-400 opacity-0 shadow-sm ring-1 ring-background transition-opacity group-hover:opacity-100',
            handle.markClass,
          )
        "
        :style="handle.markStyle"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { SelectionResizeEdges } from '@comfyorg/graph-model/arrange/selectionResize'
import { cn } from '@comfyorg/tailwind-utils'
import { isEqual } from 'es-toolkit'
import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { SELECTION_BOUNDS_PADDING } from '@/base/common/selectionBounds'
import { useWindowDragFollower } from '@/components/graph/pointerDrag/useWindowDragFollower'
import {
  hitAreaOf,
  resizeHandlesFor,
} from '@/components/graph/selectionResize/selectionResizeHandleLayout'
import type { FrameOnScreen } from '@/components/graph/selectionResize/selectionResizeHandleLayout'
import {
  resizableSelection,
  useSelectionResizeSession,
} from '@/components/graph/selectionResize/useSelectionResizeSession'
import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { createBounds } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'

const { t } = useI18n()
const canvasStore = useCanvasStore()
const { forwardEventToCanvas } = useCanvasInteractions()
const session = useSelectionResizeSession()
const { follow } = useWindowDragFollower(() => session.isResizing.value)

const frame = shallowRef<FrameOnScreen | null>(null)

function selectionFrame(canvas: LGraphCanvas): FrameOnScreen | null {
  if (canvasStore.isDraggingSelectionRectangle || !resizableSelection(canvas))
    return null
  const bounds = createBounds(canvas.selectedItems, SELECTION_BOUNDS_PADDING)
  if (!bounds) return null
  const [x, y, width, height] = bounds
  const [left, top] = canvas.ds.convertOffsetToCanvas([x, y])
  const { scale } = canvas.ds
  return {
    x: left,
    y: top,
    width: width * scale,
    height: height * scale,
    padding: SELECTION_BOUNDS_PADDING * scale,
  }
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
      }),
    )
  },
  { immediate: true },
)

const handles = computed(() => {
  const frameOnScreen = frame.value
  if (!frameOnScreen) return []
  return resizeHandlesFor(frameOnScreen, session.draggedEdges.value).map(
    (handle) => {
      const { x, y, width, height, markOffset } = hitAreaOf(
        handle.edges,
        frameOnScreen,
      )
      return {
        ...handle,
        hitAreaStyle: {
          left: `${x}px`,
          top: `${y}px`,
          width: `${width}px`,
          height: `${height}px`,
        },
        markStyle: { left: `${markOffset.x}px`, top: `${markOffset.y}px` },
      }
    },
  )
})

function startDrag(event: PointerEvent, edges: SelectionResizeEdges) {
  const { canvas } = canvasStore
  if (event.button !== 0 || !canvas) return forwardEventToCanvas(event)
  const pressedDuringDrag = session.isResizing.value
  if (!pressedDuringDrag && !session.start(edges))
    return forwardEventToCanvas(event)
  event.preventDefault()
  event.stopPropagation()
  if (pressedDuringDrag) return

  const [startX, startY] = canvas.convertEventToCanvasOffset(event)
  follow(event.pointerId, {
    move: (moveEvent) => {
      const [x, y] = canvas.convertEventToCanvasOffset(moveEvent)
      session.preview({ x: x - startX, y: y - startY })
    },
    commit: session.commit,
    cancel: session.cancel,
  })
  if (event.currentTarget instanceof HTMLElement)
    event.currentTarget.setPointerCapture(event.pointerId)
}
</script>
