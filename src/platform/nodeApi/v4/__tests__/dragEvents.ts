/** A browser drag event holding `files`, as the browser gives it to a drag-over or drop listener. */
export function dragEvent(
  type: 'dragover' | 'drop',
  files: readonly File[] = [new File(['x'], 'image.png', { type: 'image/png' })]
): DragEvent {
  const dataTransfer = new DataTransfer()
  for (const file of files) dataTransfer.items.add(file)
  const event = new DragEvent(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
  return event
}

export function fileOf(name: string, type: string): File {
  return new File(['x'], name, { type })
}
