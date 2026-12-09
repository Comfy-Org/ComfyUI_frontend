<template>
  <ul
    ref="strip"
    class="m-0 flex scrollbar-hide min-w-0 list-none gap-1.5 overflow-x-auto p-1"
    :style="{ maskImage: edgeFade }"
    :aria-label="$t('assetDetails.filmstrip')"
    @scroll.passive="measureEdges"
  >
    <li
      v-for="{ item, thumbnail } in thumbnails"
      :key="item.id"
      class="shrink-0"
    >
      <Button
        variant="secondary"
        size="unset"
        :aria-label="getAssetDisplayName(item)"
        :aria-current="item.id === currentId || undefined"
        class="size-13 overflow-hidden rounded-lg p-0 opacity-55 hover:opacity-90 aria-[current]:opacity-100 aria-[current]:outline-2 aria-[current]:outline-offset-2 aria-[current]:outline-ring"
        @click="emit('select', item)"
      >
        <img
          v-if="thumbnail.kind === 'image'"
          :src="thumbnail.src"
          alt=""
          loading="lazy"
          data-testid="asset-details-thumb-image"
          class="size-full object-cover"
          :draggable="false"
          @error="markFailed(item)"
        />
        <video
          v-else-if="thumbnail.kind === 'video'"
          :src="thumbnail.src"
          preload="metadata"
          muted
          playsinline
          tabindex="-1"
          data-testid="asset-details-thumb-video"
          class="pointer-events-none size-full object-cover"
          @error="markFailed(item)"
        />
        <AssetFileTile
          v-else
          :name="item.name"
          size="sm"
          class="absolute inset-0"
        />
      </Button>
    </li>
    <li v-if="moreStatus === 'loading'" class="shrink-0">
      <div
        role="status"
        :aria-label="$t('assetDetails.loadingMore')"
        class="flex size-13 items-center justify-center rounded-lg text-muted-foreground"
      >
        <i class="icon-[lucide--loader-circle] size-5 animate-spin" />
      </div>
    </li>
    <li v-else-if="moreStatus !== 'idle'" class="shrink-0">
      <Button
        variant="secondary"
        size="unset"
        :aria-label="retryLabel"
        :title="retryLabel"
        class="size-13 rounded-lg p-0 text-muted-foreground"
        @click="emit('loadMore')"
      >
        <i
          :class="
            cn(
              'size-5',
              moreStatus === 'failed'
                ? 'icon-[lucide--triangle-alert]'
                : 'icon-[lucide--ellipsis]'
            )
          "
        />
      </Button>
    </li>
  </ul>
</template>

<script setup lang="ts">
import { getAssetDisplayName } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import Button from '@comfyorg/design-system/button/Button'
import { getMediaTypeFromFilename } from '@comfyorg/shared-frontend-utils/formatUtil'
import { cn } from '@comfyorg/tailwind-utils'
import { useResizeObserver } from '@vueuse/core'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AssetFileTile from '@/platform/assets/components/AssetFileTile.vue'
import type { MoreAssetsStatus } from '@/platform/assets/composables/useAssetDetails'
import {
  getAssetInlineMediaUrl,
  resolveMediaSrc
} from '@/platform/assets/utils/assetUrlUtil'

const {
  assets,
  index,
  moreStatus = 'idle'
} = defineProps<{
  assets: readonly AssetItem[]
  index: number
  moreStatus?: MoreAssetsStatus
}>()

const emit = defineEmits<{
  select: [asset: AssetItem]
  loadMore: []
}>()

const { t } = useI18n()
const retryLabel = computed(() =>
  t(
    moreStatus === 'failed'
      ? 'assetDetails.loadMoreRetry'
      : 'assetDetails.loadMoreLookFurther'
  )
)

const VIDEO_POSTER_TIME = '#t=0.1'

const strip = useTemplateRef('strip')
const currentId = computed(() => assets[index]?.id)

const edges = ref({ start: false, end: false })
// lint-allow design.color-semantic-only: a mask reads only alpha, so this is the opaque stop, not a visible color
const OPAQUE = '#000'
const edgeFade = computed(() => {
  const start = edges.value.start ? 'transparent' : OPAQUE
  const end = edges.value.end ? 'transparent' : OPAQUE
  return `linear-gradient(to right, ${start}, ${OPAQUE} 48px, ${OPAQUE} calc(100% - 48px), ${end})`
})

function measureEdges() {
  const el = strip.value
  if (!el) return
  edges.value = {
    start: el.scrollLeft > 1,
    end: el.scrollLeft + el.clientWidth < el.scrollWidth - 1
  }
}

useResizeObserver(strip, measureEdges)

watch(
  [currentId, () => index, () => assets.length],
  async () => {
    await nextTick()
    strip.value
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' })
    measureEdges()
  },
  { immediate: true }
)

const failedIds = ref(new Set<string>())

function markFailed(asset: AssetItem) {
  failedIds.value.add(asset.id)
}

type Thumbnail = { kind: 'image' | 'video'; src: string } | { kind: 'tile' }

function thumbnailOf(asset: AssetItem): Thumbnail {
  if (failedIds.value.has(asset.id)) return { kind: 'tile' }
  const mediaType = getMediaTypeFromFilename(asset.name)
  const src = resolveMediaSrc(asset.thumbnail_url || asset.preview_url)
  if (mediaType === 'image' && src) return { kind: 'image', src }
  if (mediaType !== 'video') return { kind: 'tile' }
  const videoSrc = src || getAssetInlineMediaUrl(asset)
  return { kind: 'video', src: `${videoSrc}${VIDEO_POSTER_TIME}` }
}

const thumbnails = computed(() =>
  assets.map((item) => ({ item, thumbnail: thumbnailOf(item) }))
)
</script>
