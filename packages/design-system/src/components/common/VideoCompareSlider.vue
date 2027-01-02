<template>
  <div
    data-slot="video-compare-slider"
    class="relative overflow-hidden select-none"
    role="group"
    :aria-label="label"
  >
    <CompareDivider
      v-slot="{ clipStyle }"
      v-model="position"
      :label
      data-testid="video-compare-divider"
    >
      <video
        ref="baseVideo"
        :src="baseSrc"
        class="pointer-events-none absolute inset-0 size-full object-cover"
        :muted="baseMuted"
        :autoplay="motionAllowed"
        loop
        playsinline
        aria-hidden="true"
        data-testid="compare-clip"
      />
      <video
        ref="overlayVideo"
        :src="overlaySrc"
        class="pointer-events-none absolute inset-0 size-full object-cover"
        :style="clipStyle"
        :muted="overlayMuted"
        :autoplay="motionAllowed"
        loop
        playsinline
        aria-hidden="true"
        data-testid="compare-clip"
      />
    </CompareDivider>

    <slot />
  </div>
</template>

<script setup lang="ts">
import CompareDivider from '@comfyorg/design-system/media/CompareDivider'
import { usePreferredReducedMotion } from '@vueuse/core'
import { computed, ref, useTemplateRef, watchEffect } from 'vue'

const {
  baseSrc,
  overlaySrc,
  label,
  baseMuted = true,
  overlayMuted = true,
  startPosition = 50,
} = defineProps<{
  baseSrc: string
  overlaySrc: string
  label: string
  baseMuted?: boolean
  overlayMuted?: boolean
  startPosition?: number
}>()

const baseVideo = useTemplateRef<HTMLVideoElement>('baseVideo')
const overlayVideo = useTemplateRef<HTMLVideoElement>('overlayVideo')

const position = ref(Math.min(100, Math.max(0, startPosition)))

const reducedMotion = usePreferredReducedMotion()
const motionAllowed = computed(() => reducedMotion.value !== 'reduce')

watchEffect(() => {
  if (motionAllowed.value) return
  baseVideo.value?.pause()
  overlayVideo.value?.pause()
})

function syncPlayback() {
  if (baseVideo.value && overlayVideo.value) {
    overlayVideo.value.currentTime = baseVideo.value.currentTime
  }
}

defineExpose({ syncPlayback })
</script>
