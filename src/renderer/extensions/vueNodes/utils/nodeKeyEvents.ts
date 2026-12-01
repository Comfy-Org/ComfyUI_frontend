import {
  LGraphCanvas,
  deliverNodeKeyCallbacks
} from '@/lib/litegraph/src/LGraphCanvas'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'

function isEditableTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest('input, textarea, select, button') !== null)
  )
}

/** Handles key events from Vue nodes: Space pans the canvas while dragging nodes, other keys reach the selected nodes' `onKeyDown`/`onKeyUp`. */
export function forwardNodeKeyEvent(event: KeyboardEvent) {
  const canvasStore = useCanvasStore()
  const canvas = canvasStore.canvas
  if (!canvas || isEditableTarget(event.target)) return
  if (event.key === ' ') {
    if (event.type === 'keydown' && layoutStore.isDraggingVueNodes.value)
      canvas.processKey(event)
    return
  }
  if (event.defaultPrevented || canvasStore.isReadOnly) return
  LGraphCanvas.active_canvas = canvas
  deliverNodeKeyCallbacks(canvas, event)
  canvas.setDirty(true)
}
