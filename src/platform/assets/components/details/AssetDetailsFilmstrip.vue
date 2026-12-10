<template>
  <ul
    ref="strip"
    class="m-0 flex scrollbar-hide max-w-full min-w-0 list-none gap-1.5 overflow-x-auto px-12 py-1"
    :style="{ maskImage: EDGE_FADE }"
    :aria-label="$t('assetDetails.filmstrip')"
  >
    <li v-for="item in assets" :key="item.id" class="shrink-0">
      <Button
        variant="secondary"
        size="unset"
        :aria-label="getAssetDisplayName(item)"
        :aria-current="item.id === currentId || undefined"
        class="size-13 overflow-hidden rounded-lg p-0 text-muted-foreground opacity-55 hover:opacity-90 aria-[current]:opacity-100 aria-[current]:outline-2 aria-[current]:outline-offset-2 aria-[current]:outline-white"
        @click="emit('select', item)"
      >
        <img
          v-if="thumbnailSrc(item)"
          :src="thumbnailSrc(item)"
          alt=""
          loading="lazy"
          class="size-full object-cover"
          :draggable="false"
        />
        <i
          v-else
          :class="
            cn(iconForMediaType(getMediaTypeFromFilename(item.name)), 'size-5')
          "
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
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { MoreAssetsStatus } from '@/platform/assets/composables/useAssetDetails'
import { resolveMediaSrc } from '@/platform/assets/utils/assetUrlUtil'
import { iconForMediaType } from '@/platform/assets/utils/mediaIconUtil'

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

const EDGE_FADE =
  'linear-gradient(to right, transparent, #000 48px, #000 calc(100% - 48px), transparent)'

const strip = useTemplateRef('strip')
const currentId = computed(() => assets[index]?.id)

watch(
  [currentId, () => index],
  async () => {
    await nextTick()
    strip.value
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' })
  },
  { immediate: true }
)

function thumbnailSrc(asset: AssetItem): string {
  if (getMediaTypeFromFilename(asset.name) !== 'image') return ''
  return resolveMediaSrc(asset.thumbnail_url || asset.preview_url)
}
</script>
