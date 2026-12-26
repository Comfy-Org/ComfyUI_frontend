<template>
  <img
    v-if="attempt"
    :key="attempt.key"
    :src="attempt.src"
    :data-candidate-key="attempt.key"
    :draggable="false"
    v-bind="$attrs"
    @error="onError"
    @load="onLoad"
  />
  <slot v-else />
</template>

<script setup lang="ts">
import { useImageCandidates } from '@/platform/assets/composables/useImageCandidates'
import type { LocalJxlImageCandidates } from '@/platform/assets/utils/assetUrlUtil'

defineOptions({ inheritAttrs: false })
const { candidates } = defineProps<{ candidates: LocalJxlImageCandidates }>()
const emit = defineEmits<{ 'image-loaded': [width: number, height: number] }>()
const { attempt, currentImage, onError } = useImageCandidates(() => candidates)

function onLoad(event: Event) {
  const image = currentImage(event)
  if (image?.naturalWidth && image.naturalHeight)
    emit('image-loaded', image.naturalWidth, image.naturalHeight)
}
</script>
