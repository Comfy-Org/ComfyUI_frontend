<template>
  <div
    class="transition-all duration-200 ease-out motion-reduce:transition-none"
    :style="height === undefined ? undefined : { height: `${height}px` }"
  >
    <div ref="contentRef">
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'
import { ref, useTemplateRef } from 'vue'

const contentRef = useTemplateRef<HTMLElement>('contentRef')
const height = ref<number>()
useResizeObserver(contentRef, ([entry]) => {
  height.value = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height
})
</script>
