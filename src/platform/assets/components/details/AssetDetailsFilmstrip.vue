<template>
  <ul
    ref="strip"
    class="m-0 flex scrollbar-hide min-w-0 list-none gap-1.5 overflow-x-auto p-1"
    :style="{ maskImage: edgeFade }"
    :aria-label="$t('assetDetails.filmstrip')"
    @scroll.passive="measureEdges"
  >
    <li
      v-for="{ item, thumbnail, videoId } in thumbnails"
      :key="item.id"
      :data-video-thumb="videoId"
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
        <template v-else-if="thumbnail.kind === 'video'">
          <video
            :src="thumbnail.src"
            preload="metadata"
            muted
            playsinline
            tabindex="-1"
            data-testid="asset-details-thumb-video"
            :class="
              cn(
                'pointer-events-none size-full object-cover',
                !readyIds.has(item.id) && 'invisible'
              )
            "
            @loadeddata="markReady(item)"
            @error="fallBackFromVideo(item)"
          />
          <i
            v-if="!readyIds.has(item.id)"
            aria-hidden="true"
            data-testid="asset-details-thumb-loading"
            class="absolute inset-0 m-auto icon-[lucide--loader-circle] size-5 animate-spin text-muted-foreground"
          />
        </template>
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
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useTemplateRef,
  watch
} from 'vue'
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

const VIDEO_POSTER_TIME = '#t=0.1'
const NEAR_VIEW_MARGIN = '0px 120px'
const MAX_LIVE_VIDEOS = 48
const VIDEO_STALL_MS = 8000
const HAVE_METADATA = 1

const failedIds = ref(new Set<string>())
const readyIds = ref(new Set<string>())
const posterIds = ref(new Set<string>())
const liveVideoIds = ref(new Set<string>())
const inViewIds = new Set<string>()
const watchedThumbs = new Set<HTMLElement>()
const stallTimers = new Map<string, ReturnType<typeof setTimeout>>()

function stopStallTimer(id: string) {
  clearTimeout(stallTimers.get(id))
  stallTimers.delete(id)
}

function markFailed(asset: AssetItem) {
  stopStallTimer(asset.id)
  failedIds.value.add(asset.id)
}

function markReady(asset: AssetItem) {
  stopStallTimer(asset.id)
  readyIds.value.add(asset.id)
}

function fallBackFromVideo(asset: AssetItem) {
  stopStallTimer(asset.id)
  if (asset.thumbnail_url && !posterIds.value.has(asset.id))
    posterIds.value.add(asset.id)
  else failedIds.value.add(asset.id)
}

function settleStalledVideo(id: string) {
  stallTimers.delete(id)
  if (readyIds.value.has(id) || !liveVideoIds.value.has(id)) return
  const video = strip.value?.querySelector<HTMLVideoElement>(
    `[data-video-thumb="${CSS.escape(id)}"] video`
  )
  const hasMetadata = !!video && video.readyState >= HAVE_METADATA
  if (hasMetadata) readyIds.value.add(id)
  else failedIds.value.add(id)
}

function unloadVideo(id: string) {
  stopStallTimer(id)
  liveVideoIds.value.delete(id)
  readyIds.value.delete(id)
}

function unloadOldestHiddenVideos() {
  const hidden = [...liveVideoIds.value].filter((id) => !inViewIds.has(id))
  const excess = liveVideoIds.value.size - MAX_LIVE_VIDEOS
  hidden.slice(0, Math.max(excess, 0)).forEach(unloadVideo)
}

function loadVideo(id: string) {
  const wasLive = liveVideoIds.value.delete(id)
  liveVideoIds.value.add(id)
  if (wasLive) return
  stallTimers.set(
    id,
    setTimeout(() => settleStalledVideo(id), VIDEO_STALL_MS)
  )
}

function trackNearView(entries: IntersectionObserverEntry[]) {
  for (const { target, isIntersecting } of entries) {
    const id = target instanceof HTMLElement && target.dataset.videoThumb
    if (!id) continue
    if (!isIntersecting) {
      inViewIds.delete(id)
      continue
    }
    inViewIds.add(id)
    loadVideo(id)
  }
  unloadOldestHiddenVideos()
}

let nearView: IntersectionObserver | undefined

function watchVideoThumbs() {
  const el = strip.value
  if (!el) return
  nearView ??= new IntersectionObserver(trackNearView, {
    root: el,
    rootMargin: NEAR_VIEW_MARGIN
  })
  for (const thumb of watchedThumbs) {
    if (thumb.isConnected && thumb.dataset.videoThumb) continue
    nearView.unobserve(thumb)
    watchedThumbs.delete(thumb)
  }
  for (const thumb of el.querySelectorAll<HTMLElement>('[data-video-thumb]')) {
    if (watchedThumbs.has(thumb)) continue
    nearView.observe(thumb)
    watchedThumbs.add(thumb)
  }
}

function forgetRemovedAssets() {
  const present = new Set(assets.map((asset) => asset.id))
  const gone = (id: string) => !present.has(id)
  ;[...liveVideoIds.value].filter(gone).forEach(unloadVideo)
  for (const ids of [failedIds.value, posterIds.value, inViewIds]) {
    ;[...ids].filter(gone).forEach((id) => ids.delete(id))
  }
}

type Thumbnail = { kind: 'image' | 'video'; src: string } | { kind: 'tile' }

function isVideo(asset: AssetItem) {
  return getMediaTypeFromFilename(asset.name) === 'video'
}

function videoThumbnailOf(asset: AssetItem, src: string): Thumbnail {
  if (posterIds.value.has(asset.id) && src) return { kind: 'image', src }
  if (!liveVideoIds.value.has(asset.id)) return { kind: 'tile' }
  const [videoSrc] = (src || getAssetInlineMediaUrl(asset)).split('#')
  return { kind: 'video', src: `${videoSrc}${VIDEO_POSTER_TIME}` }
}

function thumbnailOf(asset: AssetItem): Thumbnail {
  if (failedIds.value.has(asset.id)) return { kind: 'tile' }
  const src = resolveMediaSrc(asset.thumbnail_url || asset.preview_url)
  if (isVideo(asset)) return videoThumbnailOf(asset, src)
  const isImage = getMediaTypeFromFilename(asset.name) === 'image'
  return isImage && src ? { kind: 'image', src } : { kind: 'tile' }
}

const thumbnails = computed(() =>
  assets.map((item) => ({
    item,
    thumbnail: thumbnailOf(item),
    videoId: isVideo(item) ? item.id : undefined
  }))
)

onMounted(watchVideoThumbs)
watch(
  () => JSON.stringify(thumbnails.value.map(({ item }) => item.id)),
  forgetRemovedAssets
)
watch(
  () => JSON.stringify(thumbnails.value.map(({ videoId }) => videoId ?? null)),
  watchVideoThumbs,
  { flush: 'post' }
)
onBeforeUnmount(() => {
  nearView?.disconnect()
  stallTimers.forEach((timer) => clearTimeout(timer))
})
</script>
