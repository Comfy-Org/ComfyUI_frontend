<template>
  <div
    v-if="sources.length && !failed"
    class="relative"
    :class="{ grid: playbackLabels }"
  >
    <video
      ref="video"
      v-bind="$attrs"
      :class="{ 'col-start-1 row-start-1': playbackLabels }"
      :poster="posterSrc || undefined"
      :autoplay="shouldAutoplay"
      :muted
      :loop
      :playsinline="playsInline"
      @play="playing = true"
      @pause="playing = false"
      @timeupdate="noteFramePlayed"
      @error="failed = true"
    >
      <source
        v-for="(source, index) in sources"
        :key="source.src"
        :src="source.src"
        :type="source.type"
        @error="failed = index === sources.length - 1"
      />
    </video>
    <img
      v-if="showsPoster"
      :src="posterSrc"
      alt=""
      class="pointer-events-none col-start-1 row-start-1"
      :class="$attrs.class"
    />
    <Button
      v-if="playbackLabels"
      variant="overlay-white"
      size="icon"
      class="absolute right-3 bottom-3"
      :aria-label="playing ? playbackLabels.pause : playbackLabels.play"
      @click="togglePlayback"
    >
      <i
        :class="playing ? 'icon-[lucide--pause]' : 'icon-[lucide--play]'"
        aria-hidden="true"
      />
    </Button>
  </div>
  <slot v-else name="fallback" />
</template>

<script setup lang="ts">
import { usePreferredReducedMotion } from '@vueuse/core'
import { computed, ref, useTemplateRef, watchEffect } from 'vue'

import Button from '@comfyorg/design-system/button/Button'

const {
  sources = [],
  posterSrc = '',
  autoplay = false,
  muted = false,
  loop = false,
  playsInline = false,
  playbackLabels
} = defineProps<{
  sources?: Array<{ src: string; type: string }>
  posterSrc?: string
  autoplay?: boolean
  muted?: boolean
  loop?: boolean
  playsInline?: boolean
  playbackLabels?: { play: string; pause: string }
}>()

defineOptions({ inheritAttrs: false })

const video = useTemplateRef('video')
const failed = ref(false)
const playing = ref(false)
const framePlayed = ref(false)
const showsPoster = computed(
  () => playbackLabels && posterSrc && !framePlayed.value
)

const reducedMotion = usePreferredReducedMotion()
const shouldAutoplay = computed(
  () => autoplay && reducedMotion.value !== 'reduce'
)

watchEffect(() => {
  if (autoplay && !shouldAutoplay.value) video.value?.pause()
})

function noteFramePlayed() {
  framePlayed.value ||= (video.value?.currentTime ?? 0) > 0
}

function togglePlayback() {
  const element = video.value
  if (!element) return
  if (!element.paused) element.pause()
  else
    element.play().catch(() => {
      playing.value = false
    })
}
</script>
