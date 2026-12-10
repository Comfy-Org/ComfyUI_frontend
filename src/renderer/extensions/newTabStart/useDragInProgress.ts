import { useEventListener } from '@vueuse/core'
import { computed, ref } from 'vue'
import type { ComputedRef } from 'vue'

import { isFileDrag } from '@/workbench/extensions/agent/utils/attachableFiles'

type DragKind = 'idle' | 'other' | 'files'

/** Tracks whether a drag is active over the page and whether it carries files. */
export function useDragInProgress(): {
  isDragging: ComputedRef<boolean>
  isDraggingFiles: ComputedRef<boolean>
} {
  const dragKind = ref<DragKind>('idle')
  const start = (event: DragEvent) => {
    dragKind.value = isFileDrag(event) ? 'files' : 'other'
  }
  const end = () => {
    dragKind.value = 'idle'
  }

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

  return {
    isDragging: computed(() => dragKind.value !== 'idle'),
    isDraggingFiles: computed(() => dragKind.value === 'files')
  }
}
