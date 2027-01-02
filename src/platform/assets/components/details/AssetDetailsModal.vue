<template>
  <Dialog :open="asset !== undefined" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay />
      <DialogContent
        v-if="shown"
        ref="content"
        maximized
        class="flex-col gap-2 border-0 bg-charcoal-950 p-2 text-white lg:flex-row"
        data-testid="asset-details-modal"
        aria-modal="true"
        @open-auto-focus="focusDialog"
        @keydown="onKeydown"
      >
        <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-4 pt-6 pb-3">
          <div
            class="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden [&_article]:max-h-full [&_video]:max-h-full [&_video]:max-w-full"
            data-testid="asset-details-viewer"
          >
            <AssetDetailsImage
              v-if="viewer === 'image'"
              ref="zoomable"
              :key="shownFile"
              :src="resultItemUrl(result)"
              :jxl-candidates="getLocalJxlImageCandidates(shown, 'inspect')"
              :alt="getAssetDisplayName(shown)"
            />
            <AssetDetailsHdrPreview
              v-else-if="viewer === 'hdr'"
              ref="zoomable"
              :key="getAssetViewUrl(shown)"
              :src="getAssetViewUrl(shown)"
            />
            <AssetDetails3dPreview
              v-else-if="viewer === '3d'"
              :key="getAssetViewUrl(shown)"
              :src="getAssetViewUrl(shown)"
            />
            <component
              :is="resultViewer"
              v-else-if="resultViewer"
              :key="shownFile"
              :result
            />
            <AssetFileTile
              v-else
              :name="shown.name"
              class="aspect-square w-full max-w-80 rounded-2xl"
            />
          </div>

          <footer
            class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4"
          >
            <AssetDetailsFilmstrip
              :assets
              :index
              :more-status
              @select="selectFromList"
              @load-more="emit('loadMore')"
            />
            <div ref="tools" class="flex items-center justify-end gap-2">
              <AssetDetailsToolSlot :shown="hasControls">
                <Button
                  variant="secondary"
                  data-testid="asset-details-controls"
                  @click="emit('openControls', shown)"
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
        </div>
        <AssetDetailsInfoPanel
          :trail
          :asset="shown"
          :root="asset"
          :loaded-image-size="zoomable?.naturalSize ?? undefined"
          :can-delete="canDelete && shown === asset"
          @update:trail="followTrail"
          @delete="emit('delete', $event)"
          @leave="emit('close')"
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
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import { DEFAULT_DARK_THEME_PRESET } from '@comfyorg/theme-core/builtInThemePresets'
import { resolveTheme } from '@comfyorg/theme-core/resolveTheme'
import type { Component } from 'vue'
import {
  computed,
  defineAsyncComponent,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'

import ResultAudio from '@/components/sidebar/tabs/queue/ResultAudio.vue'
import ResultText from '@/components/sidebar/tabs/queue/ResultText.vue'
import ResultVideo from '@/components/sidebar/tabs/queue/ResultVideo.vue'
import AssetFileTile from '@/platform/assets/components/AssetFileTile.vue'
import AssetDetailsFilmstrip from '@/platform/assets/components/details/AssetDetailsFilmstrip.vue'
import AssetDetailsImage from '@/platform/assets/components/details/AssetDetailsImage.vue'
import AssetDetailsInfoPanel from '@/platform/assets/components/details/AssetDetailsInfoPanel.vue'
import AssetDetailsToolSlot from '@/platform/assets/components/details/AssetDetailsToolSlot.vue'
import AssetDetailsZoomMenu from '@/platform/assets/components/details/AssetDetailsZoomMenu.vue'
import type { MoreAssetsStatus } from '@/platform/assets/composables/useAssetDetails'
import type { LineageStep } from '@/platform/assets/lineage/lineageTrail'
import { shownAsset } from '@/platform/assets/lineage/lineageTrail'
import {
  getAssetViewUrl,
  getLocalJxlImageCandidates,
} from '@/platform/assets/utils/assetUrlUtil'
import type { AssetViewerKind } from '@/platform/assets/utils/assetViewer'
import {
  assetToResultItem,
  resolveAssetViewer,
} from '@/platform/assets/utils/assetViewer'
import { applyTheme } from '@/platform/theme/applyTheme'
import { resultItemUrl } from '@/utils/resultItemUrl'

const AssetDetailsHdrPreview = defineAsyncComponent(
  () =>
    import('@/platform/assets/components/details/AssetDetailsHdrPreview.vue'),
)
const AssetDetails3dPreview = defineAsyncComponent(
  () =>
    import('@/platform/assets/components/details/AssetDetails3dPreview.vue'),
)

const OWNS_KEYS =
  'video, audio, input, textarea, select, [role="slider"], [role="menu"]'

const STEP_BY_KEY = new Map<string, -1 | 1>([
  ['ArrowLeft', -1],
  ['ArrowRight', 1],
])

const RESULT_VIEWERS = new Map<AssetViewerKind, Component>([
  ['video', ResultVideo],
  ['audio', ResultAudio],
  ['text', ResultText],
])

const {
  asset,
  assets,
  canDelete = false,
  moreStatus = 'idle',
} = defineProps<{
  /** The open asset; the modal is closed while there is none. */
  asset: AssetItem | undefined
  /** The list the modal was opened from, in its current order. */
  assets: readonly AssetItem[]
  index: number
  canDelete?: boolean
  moreStatus?: MoreAssetsStatus
}>()

const emit = defineEmits<{
  close: []
  step: [direction: -1 | 1]
  select: [asset: AssetItem]
  loadMore: []
  openControls: [asset: AssetItem]
  delete: [asset: AssetItem]
}>()

const trail = shallowRef<LineageStep[]>([])
const shown = computed(() => asset && shownAsset(asset, trail.value))

watch(
  () => asset?.id,
  () => {
    trail.value = []
  },
  { flush: 'sync' },
)

function selectFromList(selected: AssetItem) {
  trail.value = []
  emit('select', selected)
}

const viewer = computed(() =>
  shown.value ? resolveAssetViewer(shown.value) : 'none',
)
const result = computed(() => assetToResultItem(shown.value!))
const resultViewer = computed(() => RESULT_VIEWERS.get(viewer.value))
const hasControls = computed(
  () => viewer.value === 'hdr' || viewer.value === '3d',
)

const zoomable = useTemplateRef<InstanceType<typeof AssetDetailsImage> | null>(
  'zoomable',
)

const zoomShown = computed(() => zoomable.value?.zoomAvailable ?? false)

const tools = useTemplateRef<HTMLElement>('tools')

const content = useTemplateRef<{ $el: unknown }>('content')

// The viewer is always dark, so its subtree uses the dark theme's tokens.
watch(
  () => content.value?.$el,
  (el) => {
    if (el instanceof HTMLElement)
      applyTheme(resolveTheme(DEFAULT_DARK_THEME_PRESET), { style: el.style })
  },
  { flush: 'post' },
)

const shownFile = computed(() =>
  shown.value ? `${shown.value.id}:${resultItemUrl(result.value)}` : undefined,
)

function openDialog() {
  return tools.value?.closest<HTMLElement>('[role="dialog"]')
}

function followTrail(next: LineageStep[]) {
  trail.value = next
  openDialog()?.focus()
}

function canTakeKeys(dialog: HTMLElement, focused: Element | null) {
  if (!dialog.contains(focused) || focused?.closest('[inert]')) return false
  return !(focused instanceof HTMLButtonElement && focused.disabled)
}

watch(
  shownFile,
  (file, previousFile) => {
    if (!file || !previousFile) return
    const dialog = openDialog()
    if (dialog && !canTakeKeys(dialog, document.activeElement)) dialog.focus()
  },
  { flush: 'post' },
)

function focusDialog(event: Event) {
  event.preventDefault()
  if (event.target instanceof HTMLElement) event.target.focus()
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
  if (zoomable.value?.onKey(event.key)) event.preventDefault()
}
</script>
