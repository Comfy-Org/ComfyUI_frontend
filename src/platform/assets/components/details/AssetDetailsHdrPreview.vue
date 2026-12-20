<template>
  <div class="relative size-full">
    <div
      ref="container"
      class="absolute size-full touch-none"
      data-testid="asset-details-hdr"
    />
    <div
      v-if="viewer.loading.value"
      class="absolute inset-0 flex items-center justify-center"
    >
      {{ $t('g.loading') }}...
    </div>
    <div
      v-else-if="viewer.error.value"
      role="alert"
      class="absolute inset-0 flex flex-col items-center justify-center gap-2"
    >
      <i class="icon-[lucide--image-off] size-12" />
      <p class="text-sm">{{ $t('hdrViewer.failedToLoad') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, useTemplateRef } from 'vue'

import { useHdrViewer } from '@/composables/useHdrViewer'

const KEY_FACTOR = 1.25

const { src } = defineProps<{
  src: string
}>()

const viewer = useHdrViewer()
const container = useTemplateRef<HTMLDivElement>('container')

const zoomReady = computed(
  () =>
    !viewer.loading.value &&
    !viewer.error.value &&
    viewer.pixelScale.value !== null,
)

function onKey(key: string): boolean {
  if (!zoomReady.value) return false
  if (key === '+' || key === '=') viewer.zoomBy(KEY_FACTOR)
  else if (key === '-') viewer.zoomBy(1 / KEY_FACTOR)
  else if (key === '0') viewer.fitView()
  else return false
  return true
}

onMounted(() => {
  if (container.value) void viewer.mount(container.value, src)
})

defineExpose({
  zoomAvailable: computed(() => !viewer.error.value),
  zoomReady,
  fitted: viewer.fitted,
  scale: computed(() => (viewer.fitted.value ? null : viewer.pixelScale.value)),
  fit: viewer.fitView,
  zoomTo: viewer.zoomToPixelScale,
  onKey,
})
</script>
