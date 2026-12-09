<template>
  <span
    aria-hidden="true"
    data-testid="asset-file-tile"
    :data-kind="kind"
    :style="{ '--tile-hue': hue }"
    class="flex items-center justify-center bg-[linear-gradient(160deg,color-mix(in_oklab,var(--tile-hue)_26%,transparent),color-mix(in_oklab,var(--tile-hue)_10%,transparent))] text-[color-mix(in_oklab,var(--tile-hue)_80%,var(--color-foreground))]"
  >
    <i v-if="size === 'sm'" :class="cn(KINDS[kind].icon, 'size-4')" />
    <span v-else class="flex flex-col items-center gap-3">
      <svg
        v-if="hint.length > 0"
        viewBox="0 0 100 64"
        class="w-24 overflow-visible fill-current"
      >
        <rect
          v-for="(rect, at) in hint"
          :key="at"
          :x="rect.x"
          :y="rect.y"
          :width="rect.width"
          :height="rect.height"
          :rx="Math.min(2, rect.width / 2, rect.height / 2)"
          :class="rect.strong ? 'opacity-55' : 'opacity-28'"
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
  doc: { hue: 255, chroma: 0.09, icon: 'icon-[lucide--file-text]' },
  code: { hue: 300, chroma: 0.09, icon: 'icon-[lucide--braces]' },
  table: { hue: 155, chroma: 0.08, icon: 'icon-[lucide--sheet]' },
  audio: { hue: 45, chroma: 0.1, icon: 'icon-[lucide--audio-lines]' },
  '3d': { hue: 205, chroma: 0.08, icon: 'icon-[lucide--box]' },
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

type HintRect = {
  x: number
  y: number
  width: number
  height: number
  strong: boolean
}

type Pick = (n: number) => number

function bar(
  x: number,
  y: number,
  width: number,
  height = 4,
  strong = false
): HintRect {
  return { x, y, width, height, strong }
}

function docHint(pick: Pick) {
  return [
    bar(0, 2, 48, 7, true),
    ...[0, 1, 2, 3].map((i) => bar(0, 18 + i * 10, 70 + pick(i) * 30)),
    bar(0, 58, 40)
  ]
}

function codeHint(pick: Pick) {
  const lines = [10, 20, 20, 20, 10].flatMap((x, i) => {
    const key = 14 + pick(i) * 10
    const y = 10 + i * 10
    return [bar(x, y, key, 4, true), bar(x + key + 4, y, 60 - x - key / 2)]
  })
  return [bar(0, 0, 6, 4, true), ...lines, bar(0, 60, 6, 4, true)]
}

function tableHint() {
  return Array.from({ length: 20 }, (_, i) =>
    bar((i % 4) * 25.5, Math.floor(i / 4) * 13, 23.5, 11, i < 4)
  )
}

function audioHint(pick: Pick) {
  return Array.from({ length: 25 }, (_, i) => {
    const envelope = Math.sin(((i + 0.5) / 25) * Math.PI)
    const height = 6 + envelope * (14 + pick(i) * 30)
    return bar(i * 4 + 0.75, 32 - height / 2, 2.5, height, true)
  })
}

const HINTS: Partial<Record<TileKind, (pick: Pick) => HintRect[]>> = {
  doc: docHint,
  code: codeHint,
  table: tableHint,
  audio: audioHint
}

const hint = computed(() => HINTS[kind.value]?.(pick) ?? [])
</script>
