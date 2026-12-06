<script setup lang="ts">
import { computed, ref } from 'vue'

import type { ShareExample } from '@/platform/cloud/signedOutPreview/shareExample'
import { cn } from '@comfyorg/tailwind-utils'

const { example } = defineProps<{ example: ShareExample }>()
const emit = defineEmits<{
  failed: [src: string]
  stillSize: [still: string, aspect: string]
}>()

const loadedSrc = ref<string>()
const failedSrc = ref<string>()
const fullFailed = computed(() => failedSrc.value === example.src)
const showStill = computed(
  () => !!example.still && (fullFailed.value || loadedSrc.value !== example.src)
)
const fullClass = computed(() =>
  cn(
    'absolute inset-0 size-full object-contain',
    showStill.value && 'opacity-0'
  )
)

function showFull() {
  loadedSrc.value = example.src
}

function fail() {
  failedSrc.value = example.src
  if (!example.still) emit('failed', example.src)
}

function measureStill(event: Event) {
  const image = event.target
  if (!(image instanceof HTMLImageElement) || !example.still) return
  if (image.naturalWidth > 0 && image.naturalHeight > 0)
    emit(
      'stillSize',
      example.still,
      `${image.naturalWidth} / ${image.naturalHeight}`
    )
}
</script>
<template>
  <img
    v-if="showStill"
    :src="example.still"
    alt=""
    class="absolute inset-0 size-full object-contain"
    data-testid="shared-app-landing-example-still"
    @load="measureStill"
  />
  <template v-if="!fullFailed">
    <video
      v-if="example.kind === 'video'"
      :src="example.src"
      :poster="example.still"
      autoplay
      muted
      loop
      playsinline
      :class="fullClass"
      data-testid="shared-app-landing-example-video"
      @loadeddata="showFull"
      @error="fail"
    />
    <img
      v-else
      :src="example.src"
      alt=""
      decoding="async"
      :class="fullClass"
      data-testid="shared-app-landing-example"
      @load="showFull"
      @error="fail"
    />
  </template>
</template>
