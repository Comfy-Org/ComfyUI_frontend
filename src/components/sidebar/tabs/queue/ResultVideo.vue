<template>
  <video
    ref="video"
    data-testid="result-video"
    controls
    :autoplay="autoplay"
    class="max-h-[90vh] max-w-[90vw]"
    @error="onSourceError"
  >
    <source
      data-testid="result-video-source"
      :src="url"
      :type="htmlVideoType"
      @error="onSourceError"
    />
    {{ $t('g.videoFailedToLoad') }}
  </video>
</template>

<script setup lang="ts">
import { computed, onActivated, ref, useTemplateRef, watch } from 'vue'

import { useTelemetry } from '@comfyorg/telemetry'

import { isCloud } from '@/platform/distribution/types'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { describeImageLoadFailure } from '@/platform/telemetry/imageFailureDiagnostics'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import {
  resultItemPreviewUrl,
  resultItemUrl,
  resultItemVhsAdvancedPreviewUrl
} from '@/utils/resultItemUrl'
import {
  isVideoResult,
  resultItemHtmlVideoType
} from '@comfyorg/api-client/results/resultItem'

defineOptions({ name: 'ResultVideo' })

const props = defineProps<{
  result: AugmentedResultItem
  autoplay?: boolean
}>()

const videoElement = useTemplateRef<HTMLVideoElement>('video')

onActivated(() => {
  if (props.autoplay) void videoElement.value?.play().catch(() => {})
})

const settingStore = useSettingStore()
const { isExtensionInstalled, isExtensionEnabled } = useExtensionStore()

const playsResolvedUrl = computed(
  () => !!props.result.url && props.result.filenameIsDisplayName === true
)

const vhsPreviewFailed = ref(false)
const playsStoredPreview = computed(
  () => !!props.result.preview_id && isVideoResult(props.result)
)

const vhsAdvancedPreviews = computed(() => {
  return (
    !isCloud &&
    !playsResolvedUrl.value &&
    !vhsPreviewFailed.value &&
    !playsStoredPreview.value &&
    isExtensionInstalled('VideoHelperSuite.Core') &&
    isExtensionEnabled('VideoHelperSuite.Core') &&
    settingStore.get('VHS.AdvancedPreviews') &&
    settingStore.get('VHS.AdvancedPreviews') !== 'Never'
  )
})

const url = computed(() =>
  vhsAdvancedPreviews.value
    ? resultItemVhsAdvancedPreviewUrl(props.result)
    : resultItemPreviewUrl(props.result)
)

/**
 * The `<source>` and the `<video>` can both fire `error` for one failed load,
 * so each URL is reported once.
 */
let reportedUrl: string | undefined

function reportLoadFailure(): void {
  const failedUrl = url.value
  if (!failedUrl || failedUrl === reportedUrl) return
  reportedUrl = failedUrl
  const vhsPreview = Boolean(vhsAdvancedPreviews.value)
  const mediaErrorCode = videoElement.value?.error?.code
  void describeImageLoadFailure(failedUrl).then((metadata) => {
    useTelemetry()?.trackImageLoadFailed({
      ...metadata,
      source: 'lightbox_video',
      attempts: 1,
      timed_out: false,
      media_error_code: mediaErrorCode,
      vhs_preview: vhsPreview
    })
  })
}

function onSourceError(): void {
  reportLoadFailure()
  if (vhsAdvancedPreviews.value && resultItemUrl(props.result))
    vhsPreviewFailed.value = true
}

watch(url, () => videoElement.value?.load(), { flush: 'post' })

const htmlVideoType = computed(() =>
  playsStoredPreview.value
    ? undefined
    : vhsAdvancedPreviews.value
      ? 'video/webm'
      : resultItemHtmlVideoType(props.result)
)
</script>
