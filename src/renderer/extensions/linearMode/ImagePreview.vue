<script setup lang="ts">
import { ref } from 'vue'

import ZoomPane from '@comfyorg/design-system/media/ZoomPane'
import { cn } from '@comfyorg/tailwind-utils'

import { useExecutionStatus } from '@/renderer/extensions/linearMode/useExecutionStatus'

const { executionStatusMessage } = useExecutionStatus()

defineOptions({ inheritAttrs: false })

const { src, showSize = true } = defineProps<{
  src: string
  mobile?: boolean
  label?: string
  showSize?: boolean
}>()

const natural = ref({ width: 0, height: 0 })

function onImageLoad(event: Event) {
  if (event.target instanceof HTMLImageElement) {
    const { naturalWidth, naturalHeight } = event.target
    natural.value = { width: naturalWidth, height: naturalHeight }
  }
}
</script>
<template>
  <ZoomPane
    v-if="!mobile"
    v-slot="{ style }"
    :natural
    :class="cn('w-full flex-1 contain-size', $attrs.class as string)"
  >
    <img
      :src
      :style
      draggable="false"
      class="pointer-events-none absolute top-0 left-0 max-w-none"
      @load="onImageLoad"
    />
  </ZoomPane>
  <img
    v-else
    class="grow object-contain contain-size"
    :src
    @load="onImageLoad"
  />
  <span
    v-if="executionStatusMessage"
    class="animate-pulse self-center text-muted-foreground md:z-10"
  >
    {{ executionStatusMessage }}
  </span>
  <span
    v-else-if="showSize && natural.width && natural.height"
    class="self-center md:z-10"
  >
    {{ `${natural.width} x ${natural.height}` }}
    <template v-if="label"> | {{ label }}</template>
  </span>
</template>
