<template>
  <div class="flex flex-col gap-2 px-2 py-1 text-xs text-muted-foreground">
    <div class="flex items-center justify-between gap-6">
      <span :id="layoutLabelId">
        {{ $t('sideToolbar.mediaAssets.layout') }}
      </span>
      <ToggleGroup
        v-model="layout"
        type="single"
        :allow-empty="false"
        :aria-labelledby="layoutLabelId"
        class="rounded-lg bg-secondary p-0.5"
      >
        <ToggleGroupItem
          value="grid"
          :aria-label="$t('sideToolbar.queueProgressOverlay.viewGrid')"
        >
          <i class="icon-[lucide--layout-grid]" />
        </ToggleGroupItem>
        <ToggleGroupItem
          value="list"
          :aria-label="$t('sideToolbar.queueProgressOverlay.viewList')"
        >
          <i class="icon-[lucide--table-of-contents]" />
        </ToggleGroupItem>
      </ToggleGroup>
    </div>

    <div
      role="group"
      :aria-labelledby="sizeLabelId"
      class="flex items-center justify-between gap-6"
    >
      <span :id="sizeLabelId">
        {{ $t('sideToolbar.mediaAssets.cardSize') }}
      </span>
      <div class="flex items-center gap-1.5">
        <Button
          variant="secondary"
          size="icon-sm"
          class="size-6 rounded-full"
          :aria-label="$t('sideToolbar.mediaAssets.decreaseCardSize')"
          :disabled="!smallerSize"
          @click="setCardSize(smallerSize)"
        >
          <i class="icon-[lucide--minus]" />
        </Button>
        <div
          role="meter"
          :aria-labelledby="sizeLabelId"
          :aria-valuemin="1"
          :aria-valuemax="MEDIA_ASSET_CARD_SIZES.length"
          :aria-valuenow="sizeIndex + 1"
          :aria-valuetext="$t(CARD_SIZE_LABELS[settings.cardSize])"
          :class="
            cn(
              'flex h-4 w-24 gap-px overflow-hidden rounded-sm',
              isList && 'opacity-50',
            )
          "
        >
          <div
            v-for="(size, index) in MEDIA_ASSET_CARD_SIZES"
            :key="size"
            :class="
              cn(
                'flex-1',
                index <= sizeIndex ? 'bg-muted-foreground' : 'bg-secondary',
              )
            "
          />
        </div>
        <Button
          variant="secondary"
          size="icon-sm"
          class="size-6 rounded-full"
          :aria-label="$t('sideToolbar.mediaAssets.increaseCardSize')"
          :disabled="!largerSize"
          @click="setCardSize(largerSize)"
        >
          <i class="icon-[lucide--plus]" />
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import ToggleGroup from '@comfyorg/design-system/toggle-group/ToggleGroup'
import ToggleGroupItem from '@comfyorg/design-system/toggle-group/ToggleGroupItem'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, useId } from 'vue'

import { MEDIA_ASSET_CARD_SIZES } from './mediaAssetViewOptions'
import type {
  MediaAssetCardSize,
  MediaAssetViewSettings,
} from './mediaAssetViewOptions'

const CARD_SIZE_LABELS: Record<MediaAssetCardSize, string> = {
  small: 'sideToolbar.mediaAssets.cardSizeSmall',
  medium: 'sideToolbar.mediaAssets.cardSizeMedium',
  large: 'sideToolbar.mediaAssets.cardSizeLarge',
}

const settings = defineModel<MediaAssetViewSettings>({ required: true })

const layoutLabelId = useId()
const sizeLabelId = useId()

const layout = computed({
  get: () => settings.value.layout,
  set: (value) => {
    settings.value = { ...settings.value, layout: value }
  },
})
const isList = computed(() => layout.value === 'list')

const sizeIndex = computed(() =>
  MEDIA_ASSET_CARD_SIZES.indexOf(settings.value.cardSize),
)
const smallerSize = computed(() => sizeStep(-1))
const largerSize = computed(() => sizeStep(1))

function sizeStep(offset: number): MediaAssetCardSize | undefined {
  return isList.value
    ? undefined
    : MEDIA_ASSET_CARD_SIZES[sizeIndex.value + offset]
}

function setCardSize(cardSize: MediaAssetCardSize | undefined) {
  if (!cardSize) return
  settings.value = { ...settings.value, cardSize }
}
</script>
