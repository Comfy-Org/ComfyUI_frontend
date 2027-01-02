<template>
  <div
    v-if="previewUrl"
    class="relative size-full"
    @click="emit('preview-click')"
  >
    <template v-if="isVideoPreview">
      <template v-if="!videoFailed">
        <video
          :src="videoSrc"
          preload="metadata"
          muted
          playsinline
          class="pointer-events-none size-full object-cover"
          @error="emit('video-error')"
        />
        <VideoPlayOverlay size="sm" />
      </template>
      <i
        v-else
        aria-hidden="true"
        class="absolute inset-0 m-auto icon-[lucide--video-off] text-muted-foreground"
      />
    </template>
    <img
      v-else-if="imageSrc"
      :key="imageSrc"
      :src="imageSrc"
      :alt="previewAlt"
      :fetchpriority="imageFetchPriority"
      class="size-full object-cover"
      :draggable="false"
      @error="onImageError"
    />
    <i
      v-else
      aria-hidden="true"
      class="absolute inset-0 m-auto icon-[lucide--image] text-muted-foreground"
    />
  </div>
  <div
    v-else
    class="flex size-full items-center justify-center"
    @click="emit('preview-click')"
  >
    <i
      aria-hidden="true"
      :class="
        cn(
          iconName ?? 'icon-[lucide--image]',
          'text-muted-foreground',
          iconClass,
        )
      "
    />
  </div>
</template>

<script setup lang="ts">
import VideoPlayOverlay from '@comfyorg/design-system/media/VideoPlayOverlay'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, ref } from 'vue'

import { useRetryableMediaSrc } from '@/composables/media/useRetryableMediaSrc'
import { isCloud } from '@/platform/distribution/types'
import { api } from '@/scripts/api'

const {
  previewUrl,
  previewAlt,
  imageFetchPriority,
  iconName,
  iconClass,
  isVideoPreview,
  videoSrc,
  videoFailed,
} = defineProps<{
  previewUrl?: string
  previewAlt: string
  imageFetchPriority?: 'low'
  iconName?: string
  iconClass?: string
  isVideoPreview: boolean
  videoSrc?: string
  videoFailed: boolean
}>()

const emit = defineEmits<{
  'preview-click': []
  'video-error': []
}>()

const failedImageUrl = ref<string>()
const localThumbnail = computed(() => {
  const prefix = api.apiURL('/view?')
  if (isCloud || isVideoPreview || !previewUrl?.startsWith(prefix))
    return undefined
  const params = new URLSearchParams(previewUrl.slice(prefix.length))
  return params.has('res') ? previewUrl : undefined
})
const thumbnail = useRetryableMediaSrc(localThumbnail)
const imageSrc = computed(() => {
  if (localThumbnail.value) {
    return thumbnail.status.value === 'failed' ? undefined : thumbnail.src.value
  }
  return failedImageUrl.value !== previewUrl ? previewUrl : undefined
})

function onImageError() {
  if (localThumbnail.value) thumbnail.onError()
  else failedImageUrl.value = previewUrl
}
</script>
