import type { CanvasPointer } from '@/lib/litegraph/src/CanvasPointer'

export function bindLinkDrag(
  pointer: CanvasPointer,
  drop: NonNullable<CanvasPointer['onDragEnd']>,
  cleanup: () => void,
): void {
  const canvasWindow = pointer.element.ownerDocument.defaultView
  const cancelDrag = () => pointer.reset()
  canvasWindow?.addEventListener('blur', cancelDrag)
  pointer.onDragEnd = drop
  pointer.finally = () => {
    canvasWindow?.removeEventListener('blur', cancelDrag)
    cleanup()
  }
}
