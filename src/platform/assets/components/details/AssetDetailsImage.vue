<template>
  <div
    ref="viewport"
    :class="viewportClass"
    @wheel="zoom.onWheel"
    @pointerdown="zoom.onPointerDown"
    @pointermove="zoom.onPointerMove"
    @pointerup="zoom.onPointerUp"
    @pointercancel="zoom.onPointerUp"
    @dblclick="zoom.onDoubleClick"
  >
    <span v-if="failed">{{ $t('g.imageFailedToLoad') }}</span>
    <img
      v-else
      :key="attempt?.key"
      :src="jxlCandidates ? attempt?.src : src"
      :data-candidate-key="attempt?.key"
      :alt
      :draggable="false"
      :class="imageClass"
      :style="imageStyle"
      data-testid="asset-details-image"
      @load="onLoad"
      @error="onError"
    />
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed, ref, useTemplateRef, watch } from 'vue'

import { useImageCandidates } from '@/platform/assets/composables/useImageCandidates'
import { useImageZoom } from '@/platform/assets/composables/useImageZoom'
import type { LocalJxlImageCandidates } from '@/platform/assets/utils/assetUrlUtil'

const { src, alt, jxlCandidates } = defineProps<{
  src: string
  alt: string
  jxlCandidates?: LocalJxlImageCandidates
}>()

const viewport = useTemplateRef<HTMLElement>('viewport')
const naturalSize = ref<{ width: number; height: number } | null>(null)
const ordinaryFailed = ref(false)
const {
  attempt,
  currentImage,
  onError: candidateError,
} = useImageCandidates(() => jxlCandidates)
const failed = computed(() =>
  jxlCandidates ? !attempt.value : ordinaryFailed.value,
)
const hasNoSize = ref(false)
watch(
  () => attempt.value?.key,
  () => {
    naturalSize.value = null
    hasNoSize.value = false
  },
)
function onError(event: Event) {
  if (jxlCandidates) candidateError(event)
  else ordinaryFailed.value = true
}
const zoom = useImageZoom(
  viewport,
  naturalSize,
  computed(() => !failed.value),
)

const viewportClass = computed(() =>
  cn(
    'relative flex size-full touch-none items-center justify-center overflow-hidden',
    zoom.canPan.value &&
      (zoom.dragging.value ? 'cursor-grabbing' : 'cursor-grab'),
  ),
)

const imageStyle = computed(() => {
  const view = zoom.view.value
  const size = naturalSize.value
  if (!view || !size) return undefined
  return {
    width: `${size.width}px`,
    height: `${size.height}px`,
    transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
  }
})

const imageClass = computed(() =>
  imageStyle.value
    ? cn(
        'absolute top-0 left-0 max-w-none origin-top-left select-none',
        zoom.animate.value &&
          'transition-transform duration-200 ease-out motion-reduce:transition-none',
      )
    : 'max-h-full max-w-full object-contain',
)

function onLoad(event: Event) {
  if (jxlCandidates && !currentImage(event)) return
  if (!(event.target instanceof HTMLImageElement)) return
  const { naturalWidth: width, naturalHeight: height } = event.target
  if (width > 0 && height > 0) naturalSize.value = { width, height }
  else hasNoSize.value = true
}

defineExpose({
  naturalSize,
  zoomAvailable: computed(() => !failed.value && !hasNoSize.value),
  zoomReady: computed(() => zoom.view.value !== null),
  fitted: zoom.fitted,
  scale: zoom.scale,
  fit: () => zoom.fit(true),
  zoomTo: (scale: number) => zoom.zoomTo(scale, undefined, true),
  onKey: zoom.onKey,
})
</script>
