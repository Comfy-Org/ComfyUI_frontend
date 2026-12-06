<script setup lang="ts">
import { computed, defineAsyncComponent, useAttrs } from 'vue'

import { useTextFileContent } from '@/composables/useTextFileContent'
import ImagePreview from '@/renderer/extensions/linearMode/ImagePreview.vue'
import VideoPreview from '@comfyorg/design-system/media/VideoPreview'
import { getMediaType } from '@/renderer/extensions/linearMode/mediaTypes'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { resultItemPreviewUrl, resultItemUrl } from '@/utils/resultItemUrl'
import { cn } from '@comfyorg/tailwind-utils'

const Preview3d = defineAsyncComponent(
  () => import('@/renderer/extensions/linearMode/Preview3d.vue')
)

defineOptions({ inheritAttrs: false })

const { output } = defineProps<{
  output: AugmentedResultItem
  mobile?: boolean
}>()

const attrs = useAttrs()
const mediaType = computed(() => getMediaType(output))
const outputLabel = computed(
  () => output.display_name?.trim() || output.filename
)
const { textContent } = useTextFileContent(() =>
  mediaType.value === 'text'
    ? { content: output.content, url: resultItemUrl(output) }
    : undefined
)
const src = computed(() => resultItemPreviewUrl(output, { fullRes: true }))
</script>
<template>
  <template v-if="mediaType === 'images' || mediaType === 'video'">
    <ImagePreview
      v-if="mediaType === 'images'"
      :class="attrs.class as string"
      :mobile
      :src
      :label="outputLabel"
    />
    <VideoPreview
      v-else
      :src
      :label="outputLabel"
      :class="
        cn(
          'flex-1 object-contain md:p-3 md:contain-size',
          attrs.class as string
        )
      "
    />
  </template>
  <template v-else>
    <audio
      v-if="mediaType === 'audio'"
      :class="cn('m-auto w-full', attrs.class as string)"
      controls
      :src
    />
    <article
      v-else-if="mediaType === 'text'"
      :class="
        cn(
          'm-auto my-12 size-full max-w-2xl scroll-shadows-secondary overflow-y-auto rounded-lg bg-secondary p-4 whitespace-pre-wrap',
          attrs.class as string
        )
      "
      v-text="textContent"
    />
    <Preview3d
      v-else-if="mediaType === '3d'"
      :class="attrs.class as string"
      :model-url="src"
    />
    <span v-if="outputLabel" class="self-center text-sm">
      {{ outputLabel }}
    </span>
  </template>
</template>
