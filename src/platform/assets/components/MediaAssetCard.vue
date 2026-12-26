<template>
  <!--
    Root @click.stop keeps clicks outside the explicit selection regions from
    reaching the panel's empty-space deselection handler.
  -->
  <div
    :class="
      cn(
        'flex cursor-pointer flex-col overflow-hidden rounded-lg p-2 transition-colors duration-200',
        'group gap-2 select-none',
        selected
          ? 'ring-3 ring-muted-foreground ring-inset'
          : 'hover:bg-accent/20',
      )
    "
    :data-selected="selected"
    :data-asset-id="asset?.id"
    :draggable="true"
    @click.stop
    @contextmenu.prevent.stop="handleContextMenu"
    @dragstart="dragStart"
  >
    <!-- Top Area: Media Preview -->
    <div
      class="relative aspect-square overflow-hidden"
      @click.stop="handlePreviewClick"
      @dblclick.stop="
        (fileKind === 'image' || fileKind === 'video' || isHdr) &&
        handleZoomClick()
      "
    >
      <!-- Loading State -->
      <div v-if="loading" class="size-full animate-pulse rounded-lg bg-muted" />

      <div
        v-else-if="jxlCandidates && asset"
        class="absolute inset-0 size-full overflow-hidden rounded-sm bg-muted"
      >
        <LocalJxlImage
          :candidates="jxlCandidates"
          :alt="getAssetDisplayName(asset)"
          class="size-full object-contain transition-transform duration-300 group-hover:scale-105 group-data-[selected=true]:scale-105"
          @image-loaded="handleImageLoaded"
        >
          <div
            role="img"
            :aria-label="$t('g.imageFailedToLoad')"
            class="flex size-full items-center justify-center bg-muted"
          >
            <i class="icon-[lucide--image] size-7.5 text-muted-foreground" />
          </div>
        </LocalJxlImage>
      </div>
      <!-- Content based on asset type -->
      <component
        :is="getTopComponent(previewKind)"
        v-else-if="asset && adaptedAsset"
        :asset="adaptedAsset"
        :context="{ type: assetType }"
        :show-native-controls="
          fileKind === 'video' ? showNativeVideoControls : undefined
        "
        class="absolute inset-0"
        @download="handleDownload"
        @image-loaded="handleImageLoaded"
      />

      <LoadingOverlay :loading="isDeleting">
        <i class="icon-[lucide--trash-2] size-5" />
      </LoadingOverlay>

      <Button
        v-if="asset && !loading && !isDeleting"
        variant="overlay-white"
        size="icon"
        :class="
          cn(
            'pointer-events-none absolute top-2 left-2 z-1 size-6 rounded-full opacity-0 transition-opacity',
            'group-hover:pointer-events-auto group-hover:opacity-100',
            'focus-visible:pointer-events-auto focus-visible:opacity-100',
            !selected &&
              'bg-transparent text-white shadow-sm ring-2 ring-white ring-inset hover:bg-white/20',
          )
        "
        :aria-label="
          $t('assetBrowser.ariaLabel.assetCard', {
            name: getAssetDisplayName(asset),
            type: fileKind,
          })
        "
        :aria-pressed="selected ?? false"
        @click.stop="emit('toggle-selection')"
      >
        <i
          aria-hidden="true"
          :class="cn('icon-[lucide--check]', !selected && 'opacity-0')"
        />
      </Button>

      <!-- Action buttons overlay (top-right) -->
      <div
        v-if="asset && !loading && !isDeleting"
        :class="
          cn(
            'absolute top-2 right-2 z-1 flex flex-wrap justify-end gap-2',
            'pointer-events-none opacity-0 transition-opacity',
            'group-hover:pointer-events-auto group-hover:opacity-100',
            '[.group:has(:focus-visible)_&]:pointer-events-auto [.group:has(:focus-visible)_&]:opacity-100',
            'touch:pointer-events-auto touch:opacity-100',
          )
        "
      >
        <IconGroup background-class="bg-white">
          <Button
            variant="overlay-white"
            size="icon"
            :aria-label="$t('mediaAsset.actions.download')"
            @click.stop="handleDownload"
          >
            <i class="icon-[lucide--download]" />
          </Button>
          <Button
            variant="overlay-white"
            size="icon"
            :aria-label="$t('mediaAsset.actions.moreOptions')"
            @click.stop="handleContextMenu"
          >
            <i class="icon-[lucide--ellipsis]" />
          </Button>
        </IconGroup>
      </div>
    </div>

    <!-- Bottom Area: Media Info -->
    <div class="flex-1">
      <!-- Loading State -->
      <div v-if="loading" class="flex items-start justify-between">
        <div class="flex flex-col gap-1">
          <div class="h-4 w-24 animate-pulse rounded-sm bg-secondary" />
          <div class="h-3 w-20 animate-pulse rounded-sm bg-secondary" />
        </div>
        <div class="h-6 w-12 animate-pulse rounded-sm bg-secondary" />
      </div>

      <!-- Content -->
      <div
        v-else-if="asset && adaptedAsset"
        class="flex items-end justify-between gap-1.5"
        @click.stop="emit('select')"
      >
        <div class="flex min-w-0 flex-col gap-1">
          <MediaTitle :file-name="fileName" />
          <div class="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span v-if="formattedDuration">{{ formattedDuration }}</span>
            <span v-if="metaInfo">{{ metaInfo }}</span>
          </div>
        </div>
        <div v-if="showOutputCount" class="shrink-0">
          <Button
            :tooltip="$t('mediaAsset.actions.seeMoreOutputs')"
            :aria-label="$t('mediaAsset.actions.seeMoreOutputs')"
            variant="secondary"
            @click.stop="handleOutputCountClick"
          >
            <i class="icon-[lucide--layers]" />
            <span>{{ outputCount }}</span>
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { MediaKind } from '@comfyorg/assets-core/media'
import {
  getAssetDisplayName,
  resolveDisplayImageDimensions,
} from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import IconGroup from '@comfyorg/design-system/button-group/IconGroup'
import Button from '@comfyorg/design-system/button/Button'
import LoadingOverlay from '@comfyorg/design-system/common/LoadingOverlay'
import MediaTitle from '@comfyorg/design-system/media/MediaTitle'
import { isHdrImageFilename } from '@comfyorg/shared-frontend-utils/formatUtil'
import type { Size2D } from '@comfyorg/shared-frontend-utils/geometry'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, defineAsyncComponent, provide, ref, toRef } from 'vue'

import { getAssetType } from '@/platform/assets/adapters/outputAssetMappers'
import LocalJxlImage from '@/platform/assets/components/LocalJxlImage.vue'
import { MediaAssetKey } from '@/platform/assets/composables/mediaAssetContext'
import { useMediaAssetActions } from '@/platform/assets/composables/useMediaAssetActions'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { startAssetDrag } from '@/platform/assets/utils/assetDragUtil'
import {
  getAssetInlineMediaUrl,
  getAssetUrl,
  getLocalJxlImageCandidates,
  resolveMediaSrc,
  getAssetMediaType,
} from '@/platform/assets/utils/assetUrlUtil'
import {
  formatDuration,
  formatSize,
  getFilenameDetails,
  isPreviewableMediaType,
} from '@/utils/formatUtil'

type PreviewKind = ReturnType<typeof getAssetMediaType>

const mediaComponents = {
  top: {
    video: defineAsyncComponent(() => import('./MediaVideoTop.vue')),
    audio: defineAsyncComponent(() => import('./MediaAudioTop.vue')),
    image: defineAsyncComponent(() => import('./MediaImageTop.vue')),
    '3D': defineAsyncComponent(() => import('./Media3DTop.vue')),
    text: defineAsyncComponent(() => import('./MediaTextTop.vue')),
    other: defineAsyncComponent(() => import('./MediaOtherTop.vue')),
  },
}

function getTopComponent(kind: PreviewKind) {
  return mediaComponents.top[kind] || mediaComponents.top.other
}

const {
  asset,
  loading,
  selected,
  showOutputCount,
  outputCount,
  showNativeVideoControls = true,
} = defineProps<{
  asset?: AssetItem
  loading?: boolean
  selected?: boolean
  showOutputCount?: boolean
  outputCount?: number
  showNativeVideoControls?: boolean
}>()

const assetsStore = useAssetsStore()

// Get deletion state from store
const isDeleting = computed(() =>
  asset ? assetsStore.isAssetDeleting(asset.id) : false,
)

const emit = defineEmits<{
  // Image and info clicks use the standard selection rules.
  select: []
  // The selection control toggles only this asset in the current selection.
  'toggle-selection': []
  zoom: [asset: AssetItem]
  'output-count-click': []
  'context-menu': [event: MouseEvent, asset: AssetItem]
}>()

// Store actual image dimensions
const imageDimensions = ref<Size2D | undefined>()

const actions = useMediaAssetActions()

// Get asset type from tags
const assetType = computed(() => {
  return getAssetType(asset?.tags)
})

// Determine file type from extension
const fileKind = computed((): MediaKind => {
  return getAssetMediaType(asset?.name || '')
})

const isHdr = computed(() => isHdrImageFilename(asset?.name))

const previewKind = computed((): PreviewKind => {
  if (asset?.preview_url && isHdr.value) return 'image'
  return getAssetMediaType(asset?.name || '')
})

const canInspect = computed(
  () => isPreviewableMediaType(fileKind.value) || isHdr.value,
)

// Get filename without extension
const fileName = computed(() => {
  return getFilenameDetails(asset ? getAssetDisplayName(asset) : '').filename
})

// Video, audio and text cards load the file itself when the server sends no
// preview (Cloud's asset list has none for them), the same URL Inspect uses.
function loadsOwnFile(kind: MediaKind) {
  return kind === 'video' || kind === 'audio' || kind === 'text'
}

const jxlCandidates = computed(
  () => asset && getLocalJxlImageCandidates(asset, 'thumbnail'),
)

// Adapt AssetItem to legacy AssetMeta format for existing components
const adaptedAsset = computed(() => {
  if (!asset) return undefined
  return {
    id: asset.id,
    name: asset.name,
    display_name: asset.display_name,
    kind: fileKind.value,
    src:
      fileKind.value === '3D'
        ? getAssetUrl(asset)
        : resolveMediaSrc(asset.thumbnail_url || asset.preview_url) ||
          (loadsOwnFile(fileKind.value) ? getAssetInlineMediaUrl(asset) : ''),
    preview_url: asset.preview_url,
    preview_id: asset.preview_id,
    size: asset.size,
    tags: asset.tags || [],
    created_at: asset.created_at,
    updated_at: asset.updated_at,
    duration: asset.user_metadata?.duration
      ? Number(asset.user_metadata.duration)
      : undefined,
    dimensions: imageDimensions.value,
  }
})

provide(MediaAssetKey, {
  asset: toRef(() => adaptedAsset.value),
  context: toRef(() => ({ type: assetType.value })),
})

const formattedDuration = computed(() => {
  // Check for execution time first (from history API)
  const executionTime = asset?.user_metadata?.executionTimeInSeconds
  if (executionTime !== undefined && executionTime !== null) {
    return `${Number(executionTime).toFixed(2)}s`
  }

  // Fall back to duration for media files
  const duration = asset?.user_metadata?.duration
  if (!duration) return ''
  return formatDuration(Number(duration))
})

const displayImageDimensions = computed(() =>
  resolveDisplayImageDimensions(asset, imageDimensions.value),
)

const format = computed(() => {
  const suffix = getFilenameDetails(asset?.name ?? '').suffix
  return suffix ? suffix.toUpperCase() : ''
})

const metaInfo = computed(() => {
  if (!asset) return ''
  const parts: string[] = []
  if (format.value) parts.push(format.value)

  if (fileKind.value === 'image' && displayImageDimensions.value) {
    parts.push(
      `${displayImageDimensions.value.width}x${displayImageDimensions.value.height}`,
    )
  } else if (asset.size && ['video', 'audio', '3D'].includes(fileKind.value)) {
    parts.push(formatSize(asset.size))
  }

  return parts.join(' ')
})

function handlePreviewClick(event: MouseEvent) {
  const hasSelectionModifier = event.shiftKey || event.metaKey || event.ctrlKey
  if (fileKind.value === 'video' && !hasSelectionModifier) return
  emit('select')
}

const handleZoomClick = () => {
  if (asset && canInspect.value) {
    emit('zoom', asset)
  }
}

const handleImageLoaded = (width: number, height: number) => {
  imageDimensions.value = { width, height }
}

const handleOutputCountClick = () => {
  emit('output-count-click')
}

function handleContextMenu(event: MouseEvent) {
  if (!asset) return
  emit('context-menu', event, asset)
}

function handleDownload() {
  if (!asset) return
  actions.downloadAssets([asset])
}

function dragStart(e: DragEvent) {
  startAssetDrag(e, asset)
}
</script>
