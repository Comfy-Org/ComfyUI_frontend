<template>
  <video
    ref="video"
    :src
    preload="metadata"
    muted
    playsinline
    tabindex="-1"
    data-testid="asset-details-thumb-video"
    :class="
      cn('pointer-events-none size-full object-cover', !ready && 'invisible')
    "
    @loadstart="restartStallTimer"
    @progress="restartStallTimer"
    @loadedmetadata="restartStallTimer"
    @loadeddata="showFrame"
    @error="reportFailureBeforeFrame"
  />
  <i
    v-if="!ready"
    aria-hidden="true"
    data-testid="asset-details-thumb-loading"
    class="absolute inset-0 m-auto icon-[lucide--loader-circle] size-5 animate-spin text-muted-foreground"
  />
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { useTimeoutFn } from '@vueuse/core'
import { onBeforeUnmount, ref, useTemplateRef } from 'vue'

const STALL_MS = 8000
const HAVE_CURRENT_DATA = 2

const { src } = defineProps<{ src: string }>()

const emit = defineEmits<{
  failed: []
  stalled: []
}>()

const video = useTemplateRef('video')
const ready = ref(false)

const { start: startStallTimer, stop: stopStallTimer } = useTimeoutFn(
  () => {
    const hasFrame = (video.value?.readyState ?? 0) >= HAVE_CURRENT_DATA
    if (hasFrame) ready.value = true
    else emit('stalled')
  },
  STALL_MS,
  { immediate: false },
)

function restartStallTimer() {
  if (!ready.value) startStallTimer()
}

function reportFailureBeforeFrame() {
  if (!ready.value) emit('failed')
}

function showFrame() {
  stopStallTimer()
  ready.value = true
}

onBeforeUnmount(() => {
  stopStallTimer()
  video.value?.removeAttribute('src')
  video.value?.load()
})
</script>
