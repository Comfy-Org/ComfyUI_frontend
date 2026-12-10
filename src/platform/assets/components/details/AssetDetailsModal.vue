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
          ref="viewport"
          :class="viewportClass"
          data-testid="asset-details-viewer"
          @wheel="zoom.onWheel"
          @pointerdown="zoom.onPointerDown"
          @pointermove="zoom.onPointerMove"
          @pointerup="zoom.onPointerUp"
          @pointercancel="zoom.onPointerUp"
          @dblclick="zoom.onDoubleClick"
        >
          <template v-if="viewer === 'image'">
            <span v-if="imageFailed">{{ $t('g.imageFailedToLoad') }}</span>
            <img
              v-else
              :key="shownFile"
              :src="resultItemUrl(result)"
              :alt="getAssetDisplayName(asset)"
              :draggable="false"
              :class="imageClass"
              :style="imageStyle"
              data-testid="asset-details-image"
              @load="onImageLoad"
              @error="onImageError"
            />
          </template>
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
            <AssetDetailsToolSlot :shown="zoomable">
              <AssetDetailsZoomMenu
                :scale="zoom.scale.value"
                :disabled="!zoom.view.value"
                @fit="zoom.fit(true)"
                @zoom-to="zoom.zoomTo($event, undefined, true)"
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
import { cn } from '@comfyorg/tailwind-utils'
import { useElementSize } from '@vueuse/core'
import type { Component } from 'vue'
import { computed, ref, useTemplateRef, watch } from 'vue'

import ResultAudio from '@/components/sidebar/tabs/queue/ResultAudio.vue'
import ResultText from '@/components/sidebar/tabs/queue/ResultText.vue'
import ResultVideo from '@/components/sidebar/tabs/queue/ResultVideo.vue'
import AssetDetailsFilmstrip from '@/platform/assets/components/details/AssetDetailsFilmstrip.vue'
import AssetDetailsToolSlot from '@/platform/assets/components/details/AssetDetailsToolSlot.vue'
import AssetDetailsZoomMenu from '@/platform/assets/components/details/AssetDetailsZoomMenu.vue'
import { useImageZoom } from '@/platform/assets/composables/useImageZoom'
import type { AssetViewerKind } from '@/platform/assets/utils/assetViewer'
import {
  assetToResultItem,
  resolveAssetViewer
} from '@/platform/assets/utils/assetViewer'
import { resultItemUrl } from '@/utils/resultItemUrl'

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
}>()

const viewer = computed(() => (asset ? resolveAssetViewer(asset) : 'none'))
const result = computed(() => assetToResultItem(asset!))
const resultViewer = computed(() => RESULT_VIEWERS.get(viewer.value))

const viewport = useTemplateRef<HTMLElement>('viewport')
const naturalSize = ref<{ width: number; height: number } | null>(null)
const imageFailed = ref(false)
const imageHasNoSize = ref(false)
const zoomable = computed(
  () => viewer.value === 'image' && !imageFailed.value && !imageHasNoSize.value
)
const zoom = useImageZoom(viewport, naturalSize, zoomable)

const shownFile = computed(() =>
  asset ? `${asset.id}:${resultItemUrl(result.value)}` : undefined
)

watch(shownFile, () => {
  naturalSize.value = null
  imageFailed.value = false
  imageHasNoSize.value = false
  zoom.reset()
})

function canTakeKeys(dialog: HTMLElement, focused: Element | null) {
  if (!dialog.contains(focused) || focused?.closest('[inert]')) return false
  return !(focused instanceof HTMLButtonElement && focused.disabled)
}

watch(
  shownFile,
  (file, previousFile) => {
    if (!file || !previousFile) return
    const dialog = viewport.value?.closest<HTMLElement>('[role="dialog"]')
    if (dialog && !canTakeKeys(dialog, document.activeElement)) dialog.focus()
  },
  { flush: 'post' }
)

const imageStyle = computed(() => {
  const view = zoom.view.value
  const size = naturalSize.value
  if (!view || !size) return undefined
  return {
    width: `${size.width}px`,
    height: `${size.height}px`,
    transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`
  }
})

const viewportClass = computed(() =>
  cn(
    'relative flex min-h-0 flex-1 items-center justify-center overflow-hidden [&_article]:max-h-full [&_video]:max-h-full [&_video]:max-w-full',
    zoomable.value && 'touch-none',
    zoom.canPan.value &&
      (zoom.dragging.value ? 'cursor-grabbing' : 'cursor-grab')
  )
)

const imageClass = computed(() =>
  imageStyle.value
    ? cn(
        'absolute top-0 left-0 max-w-none origin-top-left select-none',
        zoom.animate.value &&
          'transition-transform duration-200 ease-out motion-reduce:transition-none'
      )
    : 'max-h-full max-w-full object-contain'
)

const tools = useTemplateRef<HTMLElement>('tools')
const { width: toolsWidth } = useElementSize(tools)

function isShownImage(target: EventTarget | null): target is HTMLImageElement {
  return target instanceof HTMLImageElement && target.isConnected
}

function onImageLoad(event: Event) {
  if (!isShownImage(event.target)) return
  const { naturalWidth: width, naturalHeight: height } = event.target
  if (width > 0 && height > 0) naturalSize.value = { width, height }
  else imageHasNoSize.value = true
}

function onImageError(event: Event) {
  if (isShownImage(event.target)) imageFailed.value = true
}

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
  if (zoom.onKey(event.key)) event.preventDefault()
}
</script>
