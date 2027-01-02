<template>
  <ul
    ref="strip"
    class="m-0 flex scrollbar-hide min-w-0 list-none gap-1.5 overflow-x-auto p-1"
    :style="{ maskImage: edgeFade }"
    :aria-label="$t('assetDetails.filmstrip')"
    @scroll.passive="measureEdges"
  >
    <li
      v-for="{ item, thumbnail, videoId, jxlCandidates } in thumbnails"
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
        <LocalJxlImage
          v-if="jxlCandidates"
          :candidates="jxlCandidates"
          alt=""
          loading="lazy"
          data-testid="asset-details-thumb-image"
          class="size-full object-cover"
        >
          <AssetFileTile :name="item.name" size="sm" class="absolute inset-0" />
        </LocalJxlImage>
        <img
          v-else-if="thumbnail.kind === 'image'"
          :key="thumbnail.src"
          :src="thumbnail.src"
          alt=""
          loading="lazy"
          data-testid="asset-details-thumb-image"
          class="size-full object-cover"
          :draggable="false"
          @error="markImageFailed(item, $event)"
        />
        <AssetDetailsVideoThumb
          v-else-if="thumbnail.kind === 'video'"
          :key="thumbnail.src"
          :src="thumbnail.src"
          @failed="markFailed(item)"
          @stalled="unloadVideo(item.id)"
        />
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
                : 'icon-[lucide--ellipsis]',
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
import { cn } from '@comfyorg/tailwind-utils'
import { useResizeObserver } from '@vueuse/core'
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useTemplateRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'

import AssetFileTile from '@/platform/assets/components/AssetFileTile.vue'
import AssetDetailsVideoThumb from '@/platform/assets/components/details/AssetDetailsVideoThumb.vue'
import LocalJxlImage from '@/platform/assets/components/LocalJxlImage.vue'
import type { MoreAssetsStatus } from '@/platform/assets/composables/useAssetDetails'
import {
  getAssetInlineMediaUrl,
  getLocalJxlImageCandidates,
  resolveMediaSrc,
  getAssetMediaType,
} from '@/platform/assets/utils/assetUrlUtil'
import { parseUrl } from '@/utils/urlSafety'

const {
  assets,
  index,
  moreStatus = 'idle',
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
      : 'assetDetails.loadMoreLookFurther',
  ),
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
    end: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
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
  { immediate: true },
)

const VIDEO_POSTER_TIME = '#t=0.1'
const NEAR_VIEW_MARGIN = '0px 120px'
const MAX_LIVE_VIDEOS = 48

const failedIds = ref(new Set<string>())
const failedImageUrls = ref(new Map<string, Set<string>>())
const liveVideoIds = ref(new Set<string>())
const inViewIds = new Set<string>()
const watchedThumbs = new Set<HTMLElement>()

function unloadVideo(id: string) {
  liveVideoIds.value.delete(id)
}

function markFailed(asset: AssetItem) {
  unloadVideo(asset.id)
  failedIds.value.add(asset.id)
}

function markImageFailed(asset: AssetItem, event: Event) {
  if (getAssetMediaType(asset.name) === 'video') {
    markFailed(asset)
    return
  }
  const image = event.currentTarget
  if (!(image instanceof HTMLImageElement) || !image.isConnected) return
  const src = image.src
  if (!src) return
  const failed = failedImageUrls.value.get(asset.id) ?? new Set<string>()
  failed.add(src)
  failedImageUrls.value.set(asset.id, failed)
}

function unloadOldestHiddenVideos() {
  const hidden = [...liveVideoIds.value].filter((id) => !inViewIds.has(id))
  const excess = liveVideoIds.value.size - MAX_LIVE_VIDEOS
  hidden.slice(0, Math.max(excess, 0)).forEach(unloadVideo)
}

function loadVideo(id: string) {
  liveVideoIds.value.delete(id)
  liveVideoIds.value.add(id)
}

function trackNearView(entries: IntersectionObserverEntry[]) {
  for (const { target, isIntersecting } of entries) {
    if (!(target instanceof HTMLElement) || !watchedThumbs.has(target)) continue
    const id = target.dataset.videoThumb
    if (!id || !target.isConnected) continue
    if (!isIntersecting) {
      inViewIds.delete(id)
      continue
    }
    if (inViewIds.has(id)) continue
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
    rootMargin: NEAR_VIEW_MARGIN,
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

type Thumbnail = { kind: 'image' | 'video'; src: string } | { kind: 'tile' }

function isPictureUrl(url: string) {
  const parsed = parseUrl(url, location.href)
  if (!parsed) return false
  const name = parsed.searchParams.get('filename') ?? parsed.pathname
  return getAssetMediaType(name) === 'image'
}

function videoThumbnailOf(asset: AssetItem): Thumbnail {
  const poster = resolveMediaSrc(asset.thumbnail_url)
  if (poster && isPictureUrl(poster)) return { kind: 'image', src: poster }
  if (!liveVideoIds.value.has(asset.id)) return { kind: 'tile' }
  const src =
    resolveMediaSrc(asset.thumbnail_url || asset.preview_url) ||
    getAssetInlineMediaUrl(asset)
  const [videoSrc] = src.split('#')
  return { kind: 'video', src: `${videoSrc}${VIDEO_POSTER_TIME}` }
}

function thumbnailOf(asset: AssetItem): Thumbnail {
  if (failedIds.value.has(asset.id)) return { kind: 'tile' }
  const mediaType = getAssetMediaType(asset.name)
  if (mediaType === 'video') return videoThumbnailOf(asset)
  const failed = failedImageUrls.value.get(asset.id)
  const src = resolveMediaSrc(asset.thumbnail_url || asset.preview_url)
  if (failed?.has(parseUrl(src, location.href)?.href ?? src))
    return { kind: 'tile' }
  return mediaType === 'image' && src
    ? { kind: 'image', src }
    : { kind: 'tile' }
}

const thumbnails = computed(() =>
  assets.map((item) => {
    const thumbnail = thumbnailOf(item)
    const loadsInView =
      getAssetMediaType(item.name) === 'video' &&
      thumbnail.kind !== 'image' &&
      !failedIds.value.has(item.id)
    return {
      item,
      thumbnail,
      jxlCandidates: getLocalJxlImageCandidates(item, 'thumbnail'),
      videoId: loadsInView ? item.id : undefined,
    }
  }),
)

function forgetAssetsThatNoLongerLoadInView() {
  const listedIds = new Set(assets.map((asset) => asset.id))
  const videoIds = new Set(thumbnails.value.map(({ videoId }) => videoId))
  for (const ids of [liveVideoIds.value, inViewIds]) {
    ;[...ids].filter((id) => !videoIds.has(id)).forEach((id) => ids.delete(id))
  }
  ;[...failedIds.value]
    .filter((id) => !listedIds.has(id))
    .forEach((id) => failedIds.value.delete(id))
  for (const id of failedImageUrls.value.keys()) {
    if (!listedIds.has(id)) failedImageUrls.value.delete(id)
  }
}

onMounted(watchVideoThumbs)
watch(
  () =>
    JSON.stringify(
      thumbnails.value.map(({ item, videoId }) => [item.id, !!videoId]),
    ),
  () => {
    forgetAssetsThatNoLongerLoadInView()
    watchVideoThumbs()
  },
  { flush: 'post' },
)
onBeforeUnmount(() => nearView?.disconnect())
</script>
