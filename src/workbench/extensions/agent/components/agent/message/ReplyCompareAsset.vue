<script setup lang="ts">
import { SliderRoot, SliderThumb } from 'reka-ui'
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'

import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'
import type { ReplyVisualAsset } from '@/workbench/extensions/agent/utils/replyAssets'

const { asset, beforeUrl, align, multi } = defineProps<{
  asset: ReplyVisualAsset
  beforeUrl: string
  align: ComparePair['align']
  multi: boolean
}>()

const emit = defineEmits<{
  inspect: []
  open: []
  unavailable: []
  shown: []
  dragged: []
}>()

const { t } = useI18n()

const KEY_STEP = 5
const SINGLE_MAX_HEIGHT_REM = 20

const position = defineModel<number>('position', { default: 50 })
let dragging = false

function startDrag(): void {
  dragging = true
}

function stopDrag(): void {
  dragging = false
}
const sliderValue = computed({
  get: () => [position.value],
  set: ([value]) => {
    if (value === undefined || value === position.value) return
    position.value = value
    if (dragging) emit('dragged')
  }
})

const name = computed(() => asset.label ?? asset.filename)

const natural = ref({ width: 1, height: 1 })
const beforeImage = useTemplateRef<HTMLImageElement>('beforeImage')
const afterImage = useTemplateRef<HTMLImageElement>('afterImage')

function reportShown(): void {
  if (beforeImage.value?.naturalWidth && afterImage.value?.naturalWidth) {
    emit('shown')
  }
}

function readNaturalSize(event: Event): void {
  const image = event.target
  if (!(image instanceof HTMLImageElement)) return
  if (image.naturalWidth > 0 && image.naturalHeight > 0) {
    natural.value = { width: image.naturalWidth, height: image.naturalHeight }
    reportShown()
  }
}

const frameStyle = computed(() => {
  const { width, height } = natural.value
  const ratio = width / height
  return {
    aspectRatio: `${width} / ${height}`,
    width: multi
      ? `min(100%, ${100 * ratio}cqh)`
      : `min(100%, ${SINGLE_MAX_HEIGHT_REM * ratio}rem)`
  }
})

const beforeClip = computed(() => ({
  clipPath: `inset(0 ${100 - position.value}% 0 0)`
}))

function dragResult(event: DragEvent): void {
  const url = new URL(asset.url, window.location.href).href
  event.dataTransfer?.setData('text/uri-list', url)
  event.dataTransfer?.setData('text/plain', url)
}

function onThumbKeydown(event: KeyboardEvent): void {
  const direction =
    event.key === 'ArrowLeft' || event.key === 'ArrowDown'
      ? -1
      : event.key === 'ArrowRight' || event.key === 'ArrowUp'
        ? 1
        : 0
  if (direction === 0) return
  event.preventDefault()
  event.stopPropagation()
  position.value = Math.min(
    100,
    Math.max(0, position.value + direction * KEY_STEP)
  )
}
</script>

<template>
  <div
    data-testid="reply-compare-asset"
    :class="
      cn(
        'relative flex items-center justify-center',
        multi && 'aspect-square overflow-hidden rounded-lg bg-accent',
        multi && '@container-size'
      )
    "
  >
    <div
      data-testid="reply-compare-frame"
      class="relative overflow-hidden rounded-lg bg-accent"
      :style="frameStyle"
    >
      <SliderRoot
        v-model="sliderValue"
        :min="0"
        :max="100"
        :step="1"
        thumb-alignment="overflow"
        data-testid="reply-compare-slider"
        class="pointer-events-none absolute inset-0 select-none"
      >
        <img
          ref="afterImage"
          :src="asset.url"
          :alt="name"
          data-testid="reply-compare-after"
          draggable="false"
          class="pointer-events-none absolute inset-0 size-full object-fill"
          @load="readNaturalSize"
          @error="emit('unavailable')"
        />
        <img
          ref="beforeImage"
          :src="beforeUrl"
          alt=""
          data-testid="reply-compare-before"
          draggable="false"
          :class="
            cn(
              'pointer-events-none absolute inset-0 size-full',
              align === 'cover' ? 'object-cover object-center' : 'object-fill'
            )
          "
          :style="beforeClip"
          @load="reportShown"
          @error="emit('unavailable')"
        />
        <SliderThumb
          :aria-label="
            t('agent.compare.divider', { name }, { escapeParameter: false })
          "
          :aria-valuetext="`${position}%`"
          class="pointer-events-auto top-0 bottom-0 z-10 flex w-6 cursor-ew-resize touch-none justify-center outline-none focus-visible:[&>span]:ring-2 focus-visible:[&>span]:ring-white"
          @pointerdown="startDrag"
          @lostpointercapture="stopDrag"
          @keydown="onThumbKeydown"
        >
          <span
            aria-hidden="true"
            class="pointer-events-none h-full w-0.5 bg-white shadow-[0_0_2px_rgb(0_0_0/0.6)]"
          />
          <span
            aria-hidden="true"
            class="pointer-events-none absolute top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full bg-white text-black shadow-md"
          >
            <i class="icon-[lucide--chevrons-left-right] size-3.5" />
          </span>
        </SliderThumb>
      </SliderRoot>
      <button
        type="button"
        class="absolute inset-0 cursor-zoom-in touch-pan-y rounded-lg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
        data-testid="reply-compare-inspect"
        :aria-label="t('agent.compare.inspect')"
        @click="emit('inspect')"
      />

      <span
        aria-hidden="true"
        class="pointer-events-none absolute bottom-1.5 left-1.5 rounded-sm bg-black/60 px-1.5 py-0.5 text-xs text-white"
      >
        {{ t('agent.compare.before') }}
      </span>
      <span
        aria-hidden="true"
        class="pointer-events-none absolute right-1.5 bottom-1.5 rounded-sm bg-black/60 px-1.5 py-0.5 text-xs text-white"
      >
        {{ t('agent.compare.after') }}
      </span>
      <div class="absolute top-1.5 right-1.5 z-20">
        <Button
          type="button"
          variant="overlay-white"
          size="icon"
          draggable="true"
          data-testid="reply-compare-open"
          :aria-label="
            t('agent.compare.openResult', { name }, { escapeParameter: false })
          "
          @click="emit('open')"
          @dragstart="dragResult"
        >
          <i aria-hidden="true" class="icon-[lucide--image]" />
        </Button>
      </div>
    </div>
  </div>
</template>
