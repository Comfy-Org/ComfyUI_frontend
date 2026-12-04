<template>
  <ul
    class="m-0 flex list-none justify-center gap-2 p-0"
    :aria-label="$t('assetDetails.filmstrip')"
  >
    <li v-for="item in nearby" :key="item.id">
      <Button
        variant="secondary"
        size="unset"
        :aria-label="getAssetDisplayName(item)"
        :aria-current="item.id === assets[index]?.id || undefined"
        class="size-14 overflow-hidden border-2 border-solid border-transparent p-0 text-muted-foreground opacity-60 hover:opacity-100 aria-[current]:border-primary aria-[current]:opacity-100"
        @click="emit('select', item)"
      >
        <img
          v-if="thumbnailSrc(item)"
          :src="thumbnailSrc(item)"
          alt=""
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
  </ul>
</template>

<script setup lang="ts">
import { getAssetDisplayName } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import Button from '@comfyorg/design-system/button/Button'
import { getMediaTypeFromFilename } from '@comfyorg/shared-frontend-utils/formatUtil'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'

import { resolveMediaSrc } from '@/platform/assets/utils/assetUrlUtil'
import { iconForMediaType } from '@/platform/assets/utils/mediaIconUtil'

/** Thumbnails kept on each side of the open asset; the list can hold thousands. */
const NEIGHBORS = 6

const { assets, index } = defineProps<{
  assets: readonly AssetItem[]
  index: number
}>()

const emit = defineEmits<{
  select: [asset: AssetItem]
}>()

const nearby = computed(() =>
  assets.slice(Math.max(0, index - NEIGHBORS), index + NEIGHBORS + 1)
)

/** Only an image has a preview an `<img>` can show; other types get an icon. */
function thumbnailSrc(asset: AssetItem): string {
  if (getMediaTypeFromFilename(asset.name) !== 'image') return ''
  return resolveMediaSrc(asset.thumbnail_url || asset.preview_url)
}
</script>
