<template>
  <Dialog :open="asset !== undefined" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay />
      <DialogContent
        v-if="asset"
        maximized
        class="gap-3 bg-charcoal-900 p-4 text-white"
        data-testid="asset-details-modal"
        @keydown="onKeydown"
      >
        <header class="flex items-center gap-2">
          <DialogTitle class="flex-1 truncate text-white">
            {{ getAssetDisplayName(asset) }}
          </DialogTitle>
          <DialogClose>
            <Button
              size="icon"
              variant="muted-textonly"
              class="text-white"
              :aria-label="$t('g.close')"
            >
              <i class="icon-[lucide--x]" />
            </Button>
          </DialogClose>
        </header>

        <div class="flex min-h-0 flex-1 items-center gap-2">
          <Button
            variant="secondary"
            size="icon-lg"
            class="rounded-full"
            :disabled="index <= 0"
            :aria-label="$t('g.previous')"
            @click="emit('step', -1)"
          >
            <i class="icon-[lucide--chevron-left] size-6" />
          </Button>

          <div
            class="flex size-full min-w-0 items-center justify-center [&_article]:max-h-full [&_video]:max-h-full [&_video]:max-w-full"
            data-testid="asset-details-viewer"
          >
            <ComfyImage
              v-if="viewer === 'image'"
              :key="resultItemUrl(result)"
              :src="resultItemUrl(result)"
              :contain="false"
              :alt="getAssetDisplayName(asset)"
              class="size-auto max-h-full max-w-full object-contain"
            />
            <ResultVideo
              v-else-if="viewer === 'video'"
              :key="resultItemUrl(result)"
              :result
            />
            <ResultAudio
              v-else-if="viewer === 'audio'"
              :key="resultItemUrl(result)"
              :result
            />
            <ResultText
              v-else-if="viewer === 'text'"
              :key="resultItemUrl(result)"
              :result
            />
          </div>

          <Button
            variant="secondary"
            size="icon-lg"
            class="rounded-full"
            :disabled="index >= assets.length - 1"
            :aria-label="$t('g.next')"
            @click="emit('step', 1)"
          >
            <i class="icon-[lucide--chevron-right] size-6" />
          </Button>
        </div>

        <AssetDetailsFilmstrip
          :assets
          :index
          @select="emit('select', $event)"
        />
      </DialogContent>
    </DialogPortal>
  </Dialog>
</template>

<script setup lang="ts">
import { getAssetDisplayName } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import Button from '@comfyorg/design-system/button/Button'
import Dialog from '@comfyorg/design-system/dialog/Dialog'
import DialogClose from '@comfyorg/design-system/dialog/DialogClose'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import { computed } from 'vue'

import ComfyImage from '@/components/common/ComfyImage.vue'
import ResultAudio from '@/components/sidebar/tabs/queue/ResultAudio.vue'
import ResultText from '@/components/sidebar/tabs/queue/ResultText.vue'
import ResultVideo from '@/components/sidebar/tabs/queue/ResultVideo.vue'
import AssetDetailsFilmstrip from '@/platform/assets/components/details/AssetDetailsFilmstrip.vue'
import {
  assetToResultItem,
  resolveAssetViewer
} from '@/platform/assets/utils/assetViewer'
import { resultItemUrl } from '@/utils/resultItemUrl'

/** Where the arrow keys belong to the focused control, not to the modal. */
const OWNS_ARROW_KEYS =
  'video, audio, input, textarea, select, [role="slider"], [role="menu"]'

const { asset, assets } = defineProps<{
  /** The open asset; the modal is closed while there is none. */
  asset: AssetItem | undefined
  /** The list the modal was opened from, in its current order. */
  assets: readonly AssetItem[]
  index: number
}>()

const emit = defineEmits<{
  close: []
  step: [direction: -1 | 1]
  select: [asset: AssetItem]
}>()

const viewer = computed(() => (asset ? resolveAssetViewer(asset) : 'none'))
const result = computed(() => assetToResultItem(asset!))

function onOpenChange(open: boolean) {
  if (!open) emit('close')
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  if (event.target instanceof Element && event.target.closest(OWNS_ARROW_KEYS))
    return
  event.preventDefault()
  emit('step', event.key === 'ArrowLeft' ? -1 : 1)
}
</script>
