<template>
  <ul
    ref="strip"
    class="m-0 flex scrollbar-hide min-w-0 list-none gap-1.5 overflow-x-auto p-1"
    :style="{ maskImage: fade }"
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
  </ul>
</template>

<script setup lang="ts">
import { getAssetDisplayName } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import Button from '@comfyorg/design-system/button/Button'
import { getMediaTypeFromFilename } from '@comfyorg/shared-frontend-utils/formatUtil'
import { cn } from '@comfyorg/tailwind-utils'
import { useScroll } from '@vueuse/core'
import { computed, nextTick, useTemplateRef, watch } from 'vue'

import { resolveMediaSrc } from '@/platform/assets/utils/assetUrlUtil'
import { iconForMediaType } from '@/platform/assets/utils/mediaIconUtil'

const { assets, index } = defineProps<{
  assets: readonly AssetItem[]
  index: number
}>()

const emit = defineEmits<{
  select: [asset: AssetItem]
}>()

const strip = useTemplateRef('strip')
const { arrivedState, measure } = useScroll(strip)

/** Fades the edge that has more thumbnails scrolled out of view. */
const fade = computed(() => {
  const start = arrivedState.left ? '#000' : 'transparent'
  const end = arrivedState.right ? '#000' : 'transparent'
  return `linear-gradient(to right, ${start}, #000 48px, #000 calc(100% - 48px), ${end})`
})
const currentId = computed(() => assets[index]?.id)

watch(
  currentId,
  async () => {
    await nextTick()
    strip.value
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' })
    measure()
  },
  { immediate: true }
)

/** Only an image has a preview an `<img>` can show; other types get an icon. */
function thumbnailSrc(asset: AssetItem): string {
  if (getMediaTypeFromFilename(asset.name) !== 'image') return ''
  return resolveMediaSrc(asset.thumbnail_url || asset.preview_url)
}
</script>
