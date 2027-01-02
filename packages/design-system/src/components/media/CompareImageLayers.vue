<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { useTemplateRef } from 'vue'

defineProps<{
  afterUrl: string
  beforeUrl: string
  afterAlt: string
  align: 'exact' | 'cover'
  clipStyle: { clipPath: string }
}>()

const emit = defineEmits<{
  size: [size: { width: number; height: number }]
  unavailable: []
  shown: []
}>()

const beforeImage = useTemplateRef<HTMLImageElement>('beforeImage')
const afterImage = useTemplateRef<HTMLImageElement>('afterImage')

function reportShown() {
  if (beforeImage.value?.naturalWidth && afterImage.value?.naturalWidth)
    emit('shown')
}

function readNaturalSize(event: Event) {
  const image = event.target
  if (
    image instanceof HTMLImageElement &&
    image.naturalWidth &&
    image.naturalHeight
  ) {
    emit('size', { width: image.naturalWidth, height: image.naturalHeight })
    reportShown()
  }
}
</script>

<template>
  <img
    ref="afterImage"
    data-slot="compare-image-after"
    :src="afterUrl"
    :alt="afterAlt"
    data-testid="compare-image-after"
    draggable="false"
    class="pointer-events-none absolute inset-0 size-full object-fill"
    @load="readNaturalSize"
    @error="emit('unavailable')"
  />
  <img
    ref="beforeImage"
    data-slot="compare-image-before"
    :src="beforeUrl"
    alt=""
    data-testid="compare-image-before"
    draggable="false"
    :class="
      cn(
        'pointer-events-none absolute inset-0 size-full',
        align === 'cover' ? 'object-cover object-center' : 'object-fill',
      )
    "
    :style="clipStyle"
    @load="reportShown"
    @error="emit('unavailable')"
  />
</template>
