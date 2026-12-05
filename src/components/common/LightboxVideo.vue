<template>
  <video
    ref="video"
    controls
    :autoplay="autoplay"
    data-testid="lightbox-video"
    class="max-h-[90vh] max-w-[90vw]"
    @error="onSourceError"
  >
    <source
      data-testid="lightbox-video-source"
      :src
      :type="sourceType"
      @error="onSourceError"
    />
    {{ $t('g.videoFailedToLoad') }}
  </video>
</template>

<script setup lang="ts">
import { computed, onActivated, ref, useTemplateRef, watch } from 'vue'

import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { LightboxVideoItem } from '@/types/lightboxItem'

defineOptions({ name: 'LightboxVideo' })

const { url, mimeType, advancedPreviewUrl, autoplay } = defineProps<
  Omit<LightboxVideoItem, 'kind'> & { autoplay?: boolean }
>()

const videoElement = useTemplateRef<HTMLVideoElement>('video')

onActivated(() => {
  if (autoplay) void videoElement.value?.play().catch(() => {})
})

const settingStore = useSettingStore()
const { isExtensionInstalled, isExtensionEnabled } = useExtensionStore()

const vhsAdvancedPreviews = computed(
  () =>
    isExtensionInstalled('VideoHelperSuite.Core') &&
    isExtensionEnabled('VideoHelperSuite.Core') &&
    settingStore.get('VHS.AdvancedPreviews') &&
    settingStore.get('VHS.AdvancedPreviews') !== 'Never'
)

const advancedPreviewFailed = ref(false)

const useAdvancedPreview = computed(
  () =>
    vhsAdvancedPreviews.value &&
    advancedPreviewUrl !== undefined &&
    !advancedPreviewFailed.value
)

const src = computed(() =>
  useAdvancedPreview.value ? advancedPreviewUrl : url
)
const sourceType = computed(() =>
  useAdvancedPreview.value ? 'video/webm' : mimeType
)

function onSourceError(): void {
  if (useAdvancedPreview.value && url) advancedPreviewFailed.value = true
}

watch(src, () => videoElement.value?.load(), { flush: 'post' })
</script>
