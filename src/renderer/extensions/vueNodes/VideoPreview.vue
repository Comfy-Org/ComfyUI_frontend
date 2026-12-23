<template>
  <div
    v-if="videoUrls.length > 0"
    class="video-preview flex size-full min-h-55 min-w-16 flex-col px-2"
    @keydown="handleKeyDown"
  >
    <div
      ref="videoWrapperEl"
      class="relative flex flex-1 overflow-hidden rounded-[5px] bg-node"
      tabindex="0"
      role="region"
      :aria-label="$t('g.videoPreview')"
      :aria-busy="showLoader"
      @mouseenter="handleMouseEnter"
      @mouseleave="handleMouseLeave"
      @focusin="handleFocusIn"
      @focusout="handleFocusOut"
    >
      <div
        v-if="videoError"
        role="alert"
        class="flex flex-auto flex-col items-center justify-center bg-muted py-8 text-center text-foreground"
      >
        <i class="mb-2 icon-[lucide--video-off] size-12" />
        <p class="text-sm">
          {{ $t(videoFailureMessageKey([errorCode])) }}
        </p>
        <p class="mt-1 text-xs">
          {{ getVideoFilename(currentVideoUrl) }}
        </p>
      </div>

      <Skeleton
        v-if="showLoader && !videoError"
        class="absolute inset-0 size-full"
      />

      <video
        v-if="!videoError"
        ref="videoEl"
        data-testid="main-video"
        :src="currentVideoUrl"
        :class="
          cn(
            'absolute inset-0 size-full object-contain',
            showLoader && 'invisible',
          )
        "
        preload="metadata"
        controls
        loop
        playsinline
        @loadeddata="handleVideoLoad"
        @error="handleVideoError"
      />

      <div
        v-if="isHovered || isFocused"
        class="actions absolute top-2 right-2 flex gap-2.5"
      >
        <Button
          variant="secondary"
          size="icon"
          class="shadow-sm"
          :title="$t('g.downloadVideo')"
          :aria-label="$t('g.downloadVideo')"
          @click="handleDownload"
        >
          <i class="icon-[lucide--download]" />
        </Button>

        <Button
          variant="secondary"
          size="icon"
          class="shadow-sm"
          :title="$t('g.removeVideo')"
          :aria-label="$t('g.removeVideo')"
          @click="handleRemove"
        >
          <i class="icon-[lucide--x]" />
        </Button>
      </div>

      <div
        v-if="hasMultipleVideos"
        class="absolute inset-x-2 bottom-2 flex justify-center gap-1"
      >
        <button
          v-for="(_, index) in videoUrls"
          :key="index"
          :class="getNavigationDotClass(index)"
          :aria-label="
            $t('g.viewVideoOfTotal', {
              index: index + 1,
              total: videoUrls.length,
            })
          "
          @click="setCurrentIndex(index)"
        />
      </div>
    </div>

    <div class="mt-2 text-center text-muted-foreground">
      <span
        v-if="videoError"
        class="text-destructive"
        data-testid="error-loading-video"
      >
        {{ $t('g.errorLoadingVideo') }}
      </span>
      <template v-else>
        {{
          showLoader
            ? `${$t('g.loading')}...`
            : actualDimensions || $t('g.calculatingDimensions')
        }}
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { downloadFile } from '@/base/common/downloadUtil'
import { useToast } from '@/components/ui/toast/toastStore'
import {
  MEDIA_LOAD_TIMEOUT,
  videoFailureMessageKey,
} from '@/composables/node/useNodeImage'
import { describeImageLoadFailure } from '@/platform/telemetry/imageFailureDiagnostics'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

interface VideoPreviewProps {
  readonly videoUrls: readonly string[]
  readonly nodeId?: NodeId
}

const props = defineProps<VideoPreviewProps>()

const HAVE_METADATA = 1

const { t } = useI18n()
const nodeOutputStore = useNodeOutputStore()

const currentIndex = ref(0)
const isHovered = ref(false)
const isFocused = ref(false)
const actualDimensions = ref<string | null>(null)
const videoError = ref(false)
const showLoader = ref(false)
const errorCode = ref<number>()
let loadTimeout: ReturnType<typeof setTimeout> | undefined
let stallReportedUrl: string | undefined

const videoWrapperEl = ref<HTMLDivElement>()
const videoEl = ref<HTMLVideoElement>()

const currentVideoUrl = computed(() => props.videoUrls[currentIndex.value])
const hasMultipleVideos = computed(() => props.videoUrls.length > 1)

watch(
  () => props.videoUrls,
  (newUrls, oldUrls) => {
    const urlsChanged =
      !oldUrls ||
      newUrls.length !== oldUrls.length ||
      newUrls.some((url, i) => url !== oldUrls[i])

    if (!urlsChanged) return

    if (currentIndex.value >= newUrls.length) {
      currentIndex.value = 0
    }

    actualDimensions.value = null
    videoError.value = false
    showLoader.value = newUrls.length > 0
  },
  { immediate: true },
)

const handleVideoLoad = (event: Event) => {
  if (!event.target || !(event.target instanceof HTMLVideoElement)) return
  const video = event.target
  showLoader.value = false
  videoError.value = false
  if (video.videoWidth && video.videoHeight) {
    actualDimensions.value = `${video.videoWidth} x ${video.videoHeight}`
  }
}

const handleVideoError = (event: Event) => {
  showLoader.value = false
  videoError.value = true
  actualDimensions.value = null
  errorCode.value =
    event.target instanceof HTMLVideoElement
      ? event.target.error?.code
      : undefined

  const failedUrl = currentVideoUrl.value
  if (!failedUrl || failedUrl === stallReportedUrl) return
  const mediaErrorCode = errorCode.value
  void describeImageLoadFailure(failedUrl).then((metadata) => {
    useTelemetry()?.trackImageLoadFailed({
      ...metadata,
      source: 'node_video_preview',
      attempts: 1,
      timed_out: false,
      media_error_code: mediaErrorCode,
    })
  })
}

const handleLoadStalled = (stalledUrl: string, video?: HTMLVideoElement) => {
  loadTimeout = undefined
  showLoader.value = false

  if (video && video.readyState >= HAVE_METADATA) {
    if (video.videoWidth && video.videoHeight) {
      actualDimensions.value = `${video.videoWidth} x ${video.videoHeight}`
    }
    return
  }

  stallReportedUrl = stalledUrl
  void describeImageLoadFailure(stalledUrl).then((metadata) => {
    useTelemetry()?.trackImageLoadFailed({
      ...metadata,
      source: 'node_video_preview',
      attempts: 1,
      timed_out: true,
    })
  })
}

watch(
  [showLoader, currentVideoUrl],
  ([loading, url]) => {
    if (loadTimeout !== undefined) {
      clearTimeout(loadTimeout)
      loadTimeout = undefined
    }
    if (!loading || !url) return
    stallReportedUrl = undefined
    loadTimeout = setTimeout(
      () => handleLoadStalled(url, videoEl.value),
      MEDIA_LOAD_TIMEOUT,
    )
  },
  { immediate: true },
)

onScopeDispose(() => {
  if (loadTimeout !== undefined) clearTimeout(loadTimeout)
})

watch(videoError, (hasError, hadError) => {
  if (hadError && !hasError) stallReportedUrl = undefined
})

const handleDownload = () => {
  try {
    downloadFile(currentVideoUrl.value, undefined, 'node_preview')
  } catch (error) {
    useToast().error(t('g.error'), {
      description: t('g.failedToDownloadVideo'),
      duration: 3000,
    })
  }
}

const handleRemove = () => {
  if (!props.nodeId) return
  nodeOutputStore.removeNodeOutputs(props.nodeId)
}

const setCurrentIndex = (index: number) => {
  if (currentIndex.value === index) return
  if (index >= 0 && index < props.videoUrls.length) {
    const urlChanged = props.videoUrls[index] !== currentVideoUrl.value
    currentIndex.value = index
    videoError.value = false
    if (urlChanged) {
      actualDimensions.value = null
      showLoader.value = true
    }
  }
}

const handleMouseEnter = () => {
  isHovered.value = true
}

const handleMouseLeave = () => {
  isHovered.value = false
}

const handleFocusIn = () => {
  isFocused.value = true
}

const handleFocusOut = (event: FocusEvent) => {
  if (!videoWrapperEl.value?.contains(event.relatedTarget as Node)) {
    isFocused.value = false
  }
}

const getNavigationDotClass = (index: number) =>
  cn(
    'size-2 cursor-pointer rounded-full border-0 transition-all duration-200',
    index === currentIndex.value
      ? 'bg-foreground'
      : 'bg-foreground/50 hover:bg-foreground/80',
  )

const handleKeyDown = (event: KeyboardEvent) => {
  if (props.videoUrls.length <= 1) return

  switch (event.key) {
    case 'ArrowLeft':
      event.preventDefault()
      setCurrentIndex(
        currentIndex.value > 0
          ? currentIndex.value - 1
          : props.videoUrls.length - 1,
      )
      break
    case 'ArrowRight':
      event.preventDefault()
      setCurrentIndex(
        currentIndex.value < props.videoUrls.length - 1
          ? currentIndex.value + 1
          : 0,
      )
      break
    case 'Home':
      event.preventDefault()
      setCurrentIndex(0)
      break
    case 'End':
      event.preventDefault()
      setCurrentIndex(props.videoUrls.length - 1)
      break
  }
}

const getVideoFilename = (url: string): string => {
  try {
    return (
      new URL(url, window.location.href).searchParams.get('filename') ||
      'Unknown file'
    )
  } catch {
    return 'Invalid URL'
  }
}
</script>
