<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import CompareDivider from '@comfyorg/design-system/media/CompareDivider'
import { cn } from '@comfyorg/tailwind-utils'

import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'
import type { ReplyVisualAsset } from '@/workbench/extensions/agent/utils/replyAssets'

const { asset, beforeUrl, align, multi } = defineProps<{
  asset: ReplyVisualAsset
  beforeUrl: string
  align: ComparePair['align']
  multi: boolean
}>()

const emit = defineEmits<{ inspect: []; open: []; unavailable: [] }>()

const { t } = useI18n()

const SINGLE_MAX_HEIGHT_REM = 20

const position = defineModel<number>('position', { default: 50 })

const name = computed(() => asset.label ?? asset.filename)

const natural = ref({ width: 1, height: 1 })

function readNaturalSize(event: Event): void {
  const image = event.target
  if (!(image instanceof HTMLImageElement)) return
  if (image.naturalWidth > 0 && image.naturalHeight > 0) {
    natural.value = { width: image.naturalWidth, height: image.naturalHeight }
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

function dragResult(event: DragEvent): void {
  const url = new URL(asset.url, window.location.href).href
  event.dataTransfer?.setData('text/uri-list', url)
  event.dataTransfer?.setData('text/plain', url)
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
      <CompareDivider
        v-slot="{ clipStyle }"
        v-model="position"
        :label="
          t('agent.compare.divider', { name }, { escapeParameter: false })
        "
        data-testid="reply-compare-slider"
      >
        <img
          :src="asset.url"
          :alt="name"
          data-testid="reply-compare-after"
          draggable="false"
          class="pointer-events-none absolute inset-0 size-full object-fill"
          @load="readNaturalSize"
          @error="emit('unavailable')"
        />
        <img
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
          :style="clipStyle"
          @error="emit('unavailable')"
        />
      </CompareDivider>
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
