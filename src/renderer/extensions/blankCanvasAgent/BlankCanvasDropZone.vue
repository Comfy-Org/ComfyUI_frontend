<template>
  <div
    v-if="isDragging"
    class="pointer-events-auto absolute inset-0 z-5 flex items-center justify-center bg-background/50 p-4"
    data-testid="blank-canvas-drop-zone"
    @dragover.prevent
    @drop.prevent.stop="onDrop"
  >
    <div
      class="flex size-full flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-ring text-muted-foreground"
    >
      <span
        class="flex items-center gap-2 rounded-full border border-border bg-popover px-4 py-2 text-sm text-foreground shadow-lg"
      >
        <i class="icon-[lucide--upload]" aria-hidden="true" />
        {{ t('blankCanvasAgent.dropToOpen') }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { useI18n } from 'vue-i18n'

const isDragging = defineModel<boolean>('dragging', { default: false })

const emit = defineEmits<{ drop: [file: File] }>()

const { t } = useI18n()

function carriesFiles(event: DragEvent): boolean {
  return [...(event.dataTransfer?.types ?? [])].includes('Files')
}

let depth = 0

function reset(): void {
  depth = 0
  isDragging.value = false
}

useEventListener(window, 'dragenter', (event: DragEvent) => {
  if (!carriesFiles(event)) return
  depth++
  isDragging.value = true
})
useEventListener(window, 'dragleave', (event: DragEvent) => {
  if (!carriesFiles(event)) return
  depth = Math.max(0, depth - 1)
  if (depth === 0) isDragging.value = false
})
useEventListener(window, 'drop', reset)
useEventListener(window, 'dragend', reset)
useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.key === 'Escape') reset()
})

function onDrop(event: DragEvent): void {
  reset()
  const file = event.dataTransfer?.files[0]
  if (file) emit('drop', file)
}
</script>
