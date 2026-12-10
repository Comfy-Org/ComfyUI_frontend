<template>
  <Dialog :open="asset !== undefined" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay />
      <DialogContent
        v-if="asset"
        maximized
        class="gap-3 border-0 bg-charcoal-950 p-4 text-white"
        data-testid="asset-details-modal"
        aria-modal="true"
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

        <div
          class="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden [&_article]:max-h-full [&_video]:max-h-full [&_video]:max-w-full"
          data-testid="asset-details-viewer"
        >
          <AssetDetailsImage
            v-if="viewer === 'image'"
            ref="zoomable"
            :key="shownFile"
            :src="resultItemUrl(result)"
            :alt="getAssetDisplayName(asset)"
          />
          <AssetDetailsHdrPreview
            v-else-if="viewer === 'hdr'"
            ref="zoomable"
            :key="getAssetViewUrl(asset)"
            :src="getAssetViewUrl(asset)"
          />
          <AssetDetails3dPreview
            v-else-if="viewer === '3d'"
            :key="getAssetViewUrl(asset)"
            :src="getAssetViewUrl(asset)"
          />
          <component
            :is="resultViewer"
            v-else-if="resultViewer"
            :key="shownFile"
            :result
          />
        </div>

        <footer class="flex items-center gap-3">
          <div class="shrink-0" :style="{ width: `${toolsWidth}px` }" />
          <div class="flex min-w-0 flex-1 justify-center">
            <AssetDetailsFilmstrip
              :assets
              :index
              @select="emit('select', $event)"
            />
          </div>
          <div ref="tools" class="flex shrink-0 justify-end gap-2">
            <AssetDetailsToolSlot :shown="hasControls">
              <Button
                variant="secondary"
                data-testid="asset-details-controls"
                @click="emit('openControls', asset)"
              >
                <i class="icon-[lucide--sliders-horizontal]" />
                {{ $t('assetDetails.controls') }}
              </Button>
            </AssetDetailsToolSlot>
            <AssetDetailsToolSlot :shown="zoomShown">
              <AssetDetailsZoomMenu
                :scale="zoomable?.scale ?? null"
                :disabled="!zoomable?.zoomReady"
                @fit="zoomable?.fit()"
                @zoom-to="zoomable?.zoomTo($event)"
              />
            </AssetDetailsToolSlot>
          </div>
        </footer>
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
import { useElementSize } from '@vueuse/core'
import type { Component } from 'vue'
import { computed, defineAsyncComponent, useTemplateRef, watch } from 'vue'

import ResultAudio from '@/components/sidebar/tabs/queue/ResultAudio.vue'
import ResultText from '@/components/sidebar/tabs/queue/ResultText.vue'
import ResultVideo from '@/components/sidebar/tabs/queue/ResultVideo.vue'
import AssetDetailsFilmstrip from '@/platform/assets/components/details/AssetDetailsFilmstrip.vue'
import AssetDetailsImage from '@/platform/assets/components/details/AssetDetailsImage.vue'
import AssetDetailsToolSlot from '@/platform/assets/components/details/AssetDetailsToolSlot.vue'
import AssetDetailsZoomMenu from '@/platform/assets/components/details/AssetDetailsZoomMenu.vue'
import { getAssetViewUrl } from '@/platform/assets/utils/assetUrlUtil'
import type { AssetViewerKind } from '@/platform/assets/utils/assetViewer'
import {
  assetToResultItem,
  resolveAssetViewer
} from '@/platform/assets/utils/assetViewer'
import { resultItemUrl } from '@/utils/resultItemUrl'

const AssetDetailsHdrPreview = defineAsyncComponent(
  () =>
    import('@/platform/assets/components/details/AssetDetailsHdrPreview.vue')
)
const AssetDetails3dPreview = defineAsyncComponent(
  () => import('@/platform/assets/components/details/AssetDetails3dPreview.vue')
)

const OWNS_KEYS =
  'video, audio, input, textarea, select, [role="slider"], [role="menu"]'

const STEP_BY_KEY = new Map<string, -1 | 1>([
  ['ArrowLeft', -1],
  ['ArrowRight', 1]
])

const RESULT_VIEWERS = new Map<AssetViewerKind, Component>([
  ['video', ResultVideo],
  ['audio', ResultAudio],
  ['text', ResultText]
])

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
  openControls: [asset: AssetItem]
}>()

const viewer = computed(() => (asset ? resolveAssetViewer(asset) : 'none'))
const result = computed(() => assetToResultItem(asset!))
const resultViewer = computed(() => RESULT_VIEWERS.get(viewer.value))
const hasControls = computed(
  () => viewer.value === 'hdr' || viewer.value === '3d'
)

const zoomable = useTemplateRef<InstanceType<typeof AssetDetailsImage> | null>(
  'zoomable'
)

const zoomShown = computed(() => zoomable.value?.zoomAvailable ?? false)

const tools = useTemplateRef<HTMLElement>('tools')
const { width: toolsWidth } = useElementSize(tools)

const shownFile = computed(() =>
  asset ? `${asset.id}:${resultItemUrl(result.value)}` : undefined
)

function canTakeKeys(dialog: HTMLElement, focused: Element | null) {
  if (!dialog.contains(focused) || focused?.closest('[inert]')) return false
  return !(focused instanceof HTMLButtonElement && focused.disabled)
}

watch(
  shownFile,
  (file, previousFile) => {
    if (!file || !previousFile) return
    const dialog = tools.value?.closest<HTMLElement>('[role="dialog"]')
    if (dialog && !canTakeKeys(dialog, document.activeElement)) dialog.focus()
  },
  { flush: 'post' }
)

function onOpenChange(open: boolean) {
  if (!open) emit('close')
}

function ownsKeys(target: EventTarget | null) {
  return target instanceof Element && target.closest(OWNS_KEYS) !== null
}

function onKeydown(event: KeyboardEvent) {
  if (event.key.startsWith('Arrow')) event.stopPropagation()
  if (ownsKeys(event.target)) return
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const direction = STEP_BY_KEY.get(event.key)
  if (direction && !event.shiftKey) {
    event.preventDefault()
    emit('step', direction)
    return
  }
  if (zoomable.value?.onKey(event.key)) event.preventDefault()
}
</script>
