import type { NodeId } from '@comfyorg/graph-model/nodeId'

// Keep a refusal local to the exact draft, even when another widget on the
// same host changes before focus moves.
const refusedDrafts = new WeakMap<HTMLTextAreaElement, string>()

export function markRefusedTextarea(nodeId: NodeId, name: string) {
  const field = document.activeElement
  if (!(field instanceof HTMLTextAreaElement)) return
  if (
    field.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId === nodeId &&
    field.closest<HTMLElement>('[data-widget-name]')?.dataset.widgetName ===
      name
  ) {
    refusedDrafts.set(field, field.value)
  }
}

export function consumeTextareaRefusal(field: HTMLTextAreaElement) {
  const refused = refusedDrafts.get(field) === field.value
  refusedDrafts.delete(field)
  return refused
}
