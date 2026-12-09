<template>
  <span
    aria-hidden="true"
    data-testid="asset-file-tile"
    :data-kind="kind"
    :style="{ '--tile-hue': hue }"
    class="flex items-center justify-center bg-[linear-gradient(160deg,color-mix(in_oklab,color-mix(in_oklab,var(--tile-hue)_30%,var(--color-foreground))_9%,transparent),color-mix(in_oklab,var(--color-foreground)_2%,transparent))] text-[color-mix(in_oklab,var(--tile-hue)_30%,var(--color-muted-foreground))]"
  >
    <i v-if="size === 'sm'" :class="cn(KINDS[kind].icon, 'size-4')" />
    <span v-else class="flex flex-col items-center gap-3">
      <svg
        v-if="kind === 'doc'"
        viewBox="0 0 100 64"
        class="w-24 overflow-visible fill-current"
      >
        <rect x="0" y="2" width="48" height="7" rx="2" :class="STRONG" />
        <rect
          v-for="line in docLines"
          :key="line.y"
          x="0"
          :y="line.y"
          :width="line.width"
          height="4"
          rx="2"
          :class="FAINT"
        />
      </svg>
      <svg
        v-else-if="kind === 'code'"
        viewBox="0 0 100 64"
        class="w-24 overflow-visible fill-current"
      >
        <rect x="0" y="0" width="6" height="4" rx="2" :class="STRONG" />
        <template v-for="line in codeLines" :key="line.y">
          <rect
            :x="line.x"
            :y="line.y"
            :width="line.key"
            height="4"
            rx="2"
            :class="STRONG"
          />
          <rect
            :x="line.x + line.key + 4"
            :y="line.y"
            :width="60 - line.x - line.key / 2"
            height="4"
            rx="2"
            :class="FAINT"
          />
        </template>
        <rect x="0" y="60" width="6" height="4" rx="2" :class="STRONG" />
      </svg>
      <svg
        v-else-if="kind === 'table'"
        viewBox="0 0 100 64"
        class="w-24 overflow-visible fill-current"
      >
        <template v-for="row in 5" :key="row">
          <rect
            v-for="column in 4"
            :key="column"
            :x="(column - 1) * 25.5"
            :y="(row - 1) * 13"
            width="23.5"
            height="11"
            rx="2"
            :class="row === 1 ? STRONG : FAINT"
          />
        </template>
      </svg>
      <svg
        v-else-if="kind === 'audio'"
        viewBox="0 0 100 64"
        class="w-24 overflow-visible fill-current"
      >
        <rect
          v-for="bar in waveBars"
          :key="bar.x"
          :x="bar.x"
          :y="32 - bar.height / 2"
          width="2.5"
          :height="bar.height"
          rx="1.25"
          :class="STRONG"
        />
      </svg>
      <i v-else :class="cn(KINDS[kind].icon, 'size-14 opacity-70')" />
      <span v-if="extension" class="text-base/none font-semibold tracking-wide">
        .{{ extension }}
      </span>
    </span>
  </span>
</template>

<script setup lang="ts">
import { getMediaTypeFromFilename } from '@comfyorg/shared-frontend-utils/formatUtil'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'

type TileKind =
  | 'doc'
  | 'code'
  | 'table'
  | 'audio'
  | '3d'
  | 'image'
  | 'video'
  | 'file'

const KINDS: Record<TileKind, { hue: number; chroma: number; icon: string }> = {
  doc: { hue: 255, chroma: 0.05, icon: 'icon-[lucide--file-text]' },
  code: { hue: 300, chroma: 0.05, icon: 'icon-[lucide--braces]' },
  table: { hue: 155, chroma: 0.05, icon: 'icon-[lucide--sheet]' },
  audio: { hue: 45, chroma: 0.06, icon: 'icon-[lucide--audio-lines]' },
  '3d': { hue: 205, chroma: 0.045, icon: 'icon-[lucide--box]' },
  image: { hue: 0, chroma: 0, icon: 'icon-[lucide--image]' },
  video: { hue: 0, chroma: 0, icon: 'icon-[lucide--video]' },
  file: { hue: 0, chroma: 0, icon: 'icon-[lucide--binary]' }
}

const KIND_BY_EXTENSION: Record<string, TileKind> = {
  md: 'doc',
  txt: 'doc',
  json: 'code',
  yaml: 'code',
  yml: 'code',
  csv: 'table',
  tsv: 'table'
}

const KIND_BY_MEDIA_TYPE: Record<string, TileKind> = {
  text: 'doc',
  audio: 'audio',
  '3D': '3d',
  image: 'image',
  video: 'video'
}

const STRONG = 'opacity-55'
const FAINT = 'opacity-28'

const { name, size = 'lg' } = defineProps<{
  /** The file name; its extension picks the kind and labels the tile. */
  name: string
  /** `sm` keeps only the wash and the kind's icon, for thumbnails. */
  size?: 'sm' | 'lg'
}>()

const extension = computed(() => {
  const filename = name.slice(name.lastIndexOf('/') + 1)
  const dot = filename.lastIndexOf('.')
  return dot > 0 ? filename.slice(dot + 1).toLowerCase() : ''
})

const kind = computed<TileKind>(
  () =>
    KIND_BY_EXTENSION[extension.value] ??
    KIND_BY_MEDIA_TYPE[getMediaTypeFromFilename(name)] ??
    'file'
)

const hue = computed(() => {
  const { chroma, hue } = KINDS[kind.value]
  return `oklch(0.64 ${chroma} ${hue})`
})

const nameHash = computed(() =>
  [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7)
)

function pick(n: number) {
  return (((nameHash.value + n * 2654435761) >>> 0) % 1000) / 1000
}

const docLines = computed(() =>
  [0, 1, 2, 3, 4].map((i) => ({
    y: 18 + i * 10,
    width: i === 4 ? 40 : 70 + pick(i) * 30
  }))
)

const codeLines = computed(() =>
  [10, 20, 20, 20, 10].map((x, i) => ({
    y: 10 + i * 10,
    x,
    key: 14 + pick(i) * 10
  }))
)

const waveBars = computed(() =>
  Array.from({ length: 25 }, (_, i) => {
    const envelope = Math.sin(((i + 0.5) / 25) * Math.PI)
    return { x: i * 4 + 0.75, height: 6 + envelope * (14 + pick(i) * 30) }
  })
)
</script>
