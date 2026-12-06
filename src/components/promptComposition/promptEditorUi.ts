export const promptTextareaClass =
  'resize-y rounded-md border-(length:--node-widget-border-width) border-solid border-node-border bg-input font-mono text-(length:--comfy-textarea-font-size) leading-normal focus-visible:ring'

export function promptHistoryAction(
  event: KeyboardEvent,
  { readOnly }: { readOnly: boolean }
) {
  if (
    readOnly ||
    event.isComposing ||
    !(event.ctrlKey || event.metaKey) ||
    event.key.toLowerCase() !== 'z'
  )
    return
  event.preventDefault()
  event.stopPropagation()
  return event.shiftKey ? 'redo' : 'undo'
}
