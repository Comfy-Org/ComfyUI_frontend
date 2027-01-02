<template>
  <div v-if="renderError" class="node-error p-2 text-sm text-destructive">
    {{ st('nodeErrors.content', 'Node Content Error') }}
  </div>
  <div v-else class="lg-node-content flex min-h-0 flex-1 flex-col">
    <slot>
      <VideoPreview
        v-if="hasMedia && media?.type === 'video'"
        :image-urls="media.items.map((item) => resultItemPreviewUrl(item))"
        :output-items="media.items"
        :node-id
        :source-execution-id
        :fits-container
        class="mt-2 flex-auto"
      />
      <AudioPreview
        v-else-if="hasMedia && media?.type === 'audio'"
        :audio-urls="media.items.map((item) => resultItemPreviewUrl(item))"
        class="mt-2 flex-auto"
      />
      <ImagePreview
        v-else-if="hasMedia && media?.type === 'image'"
        :items="media.items"
        :node-id
        :full-resolution
        :sole-image
        class="flex-auto"
        :style="{
          marginTop: `${IMAGE_PREVIEW_MARGIN_TOP}px`,
          ...(fitsContainer && { minHeight: 0 }),
        }"
      />
    </slot>
  </div>
</template>

<script setup lang="ts">
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import AudioPreview from '@comfyorg/design-system/media/AudioPreview'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { computed, onErrorCaptured, ref } from 'vue'

import { useErrorHandling } from '@/composables/useErrorHandling'
import { st } from '@/i18n'
import VideoPreview from '@/renderer/extensions/vueNodes/VideoPreview.vue'
import { resultItemPreviewUrl } from '@/utils/resultItemUrl'

import ImagePreview from './ImagePreview.vue'
import { IMAGE_PREVIEW_MARGIN_TOP } from './imagePreviewLayout'

const {
  nodeId,
  sourceExecutionId,
  media,
  fullResolution,
  soleImage,
  fitsContainer,
} = defineProps<{
  nodeId?: NodeId
  sourceExecutionId?: NodeExecutionId
  media?: { type: 'video' | 'image' | 'audio'; items: AugmentedResultItem[] }
  fullResolution?: boolean
  soleImage?: boolean
  fitsContainer?: boolean
}>()

const hasMedia = computed(() => media && media.items.length > 0)

const renderError = ref<string | null>(null)
const { toastErrorHandler } = useErrorHandling()

onErrorCaptured((error) => {
  renderError.value = error.message
  toastErrorHandler(error)
  return false
})
</script>
