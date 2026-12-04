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

import { useSettingStore } from '@/platform/settings/settingStore'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import {
  resultItemUrl,
  resultItemVhsAdvancedPreviewUrl
} from '@/utils/resultItemUrl'
import { resultItemHtmlVideoType } from '@comfyorg/api-client/results/resultItem'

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

const vhsAdvancedPreviews = computed(() => {
  return (
    !playsResolvedUrl.value &&
    !vhsPreviewFailed.value &&
    isExtensionInstalled('VideoHelperSuite.Core') &&
    isExtensionEnabled('VideoHelperSuite.Core') &&
    settingStore.get('VHS.AdvancedPreviews') &&
    settingStore.get('VHS.AdvancedPreviews') !== 'Never'
  )
})

const url = computed(() =>
  vhsAdvancedPreviews.value
    ? resultItemVhsAdvancedPreviewUrl(props.result)
    : resultItemUrl(props.result)
)

function onSourceError(): void {
  if (vhsAdvancedPreviews.value && resultItemUrl(props.result))
    vhsPreviewFailed.value = true
}

watch(url, () => videoElement.value?.load(), { flush: 'post' })

const htmlVideoType = computed(() =>
  vhsAdvancedPreviews.value
    ? 'video/webm'
    : resultItemHtmlVideoType(props.result)
)
</script>
