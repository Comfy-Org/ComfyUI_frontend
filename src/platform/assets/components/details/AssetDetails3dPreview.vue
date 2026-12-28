<template>
  <div
    class="relative size-full"
    @mouseenter="viewer.handleMouseEnter"
    @mouseleave="viewer.handleMouseLeave"
  >
    <div
      ref="container"
      class="absolute size-full"
      data-testid="asset-details-3d"
    />
  </div>
</template>

<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'

import { useLoad3dViewer } from '@/extensions/core/load3d/composables/useLoad3dViewer'

const { src, saveThumbnail = true } = defineProps<{
  src: string
  saveThumbnail?: boolean
}>()

const viewer = useLoad3dViewer()
const container = useTemplateRef<HTMLDivElement>('container')

useResizeObserver(container, () => viewer.handleResize())

onMounted(() => {
  if (container.value)
    void viewer.initializeStandaloneViewer(container.value, src, saveThumbnail)
})

onBeforeUnmount(() => viewer.cleanup())
</script>
