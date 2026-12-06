import { useEventListener } from '@vueuse/core'
import { ref } from 'vue'
import type { Ref } from 'vue'

/** Whether something is being dragged over the page, from a sidebar item to a file from the desktop. */
export function useDragInProgress(): Readonly<Ref<boolean>> {
  const dragging = ref(false)
  const start = () => (dragging.value = true)
  const end = () => (dragging.value = false)

  useEventListener(window, 'dragstart', start, { capture: true })
  useEventListener(window, 'dragenter', start, { capture: true })
  useEventListener(window, 'dragend', end, { capture: true })
  useEventListener(window, 'drop', end, { capture: true })
  useEventListener(
    window,
    'dragleave',
    (event: DragEvent) => {
      if (!event.relatedTarget) end()
    },
    { capture: true }
  )

  return dragging
}
