import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

export function shouldIgnoreCopyPaste(target: EventTarget | null): boolean {
  const isTextInput =
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable) ||
    (target instanceof HTMLInputElement &&
      ![
        'button',
        'checkbox',
        'file',
        'hidden',
        'image',
        'radio',
        'range',
        'reset',
        'submit'
      ].includes(target.type))
  const selection = window.getSelection()
  return (
    isTextInput ||
    useCanvasStore().linearMode ||
    (selection !== null && !selection.isCollapsed)
  )
}

/** Marks a text field where pasted nodes, media and workflows go to the canvas and plain text stays in the field. */
export const CANVAS_PASTE_ATTRIBUTE = 'data-canvas-paste'

export function prefersCanvasPaste(target: EventTarget | null): boolean {
  return (
    target instanceof Element && target.hasAttribute(CANVAS_PASTE_ATTRIBUTE)
  )
}
