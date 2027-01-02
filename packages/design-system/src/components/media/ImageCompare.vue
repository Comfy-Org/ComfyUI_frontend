<script setup lang="ts">
import { computed, ref } from 'vue'

import CompareDivider from './CompareDivider.vue'
import CompareImageLayers from './CompareImageLayers.vue'

const { maxHeight = '20rem' } = defineProps<{
  afterUrl: string
  beforeUrl: string
  afterAlt: string
  align: 'exact' | 'cover'
  dividerLabel: string
  beforeLabel: string
  afterLabel: string
  maxHeight?: string
}>()

const position = defineModel<number>('position', { default: 50 })
const emit = defineEmits<{
  unavailable: []
  shown: []
  dragged: []
}>()
const natural = ref({ width: 1, height: 1 })
const frameStyle = computed(() => {
  const { width, height } = natural.value
  return {
    aspectRatio: `${width} / ${height}`,
    width: `min(100%, calc(${maxHeight} * ${width / height}))`,
  }
})
</script>

<template>
  <div
    data-slot="image-compare"
    data-testid="compare-image-frame"
    class="relative overflow-hidden rounded-lg bg-accent"
    :style="frameStyle"
  >
    <CompareDivider
      v-slot="{ clipStyle }"
      v-model="position"
      :label="dividerLabel"
      data-testid="compare-image-slider"
      @dragged.once="emit('dragged')"
    >
      <CompareImageLayers
        :after-url
        :before-url
        :after-alt
        :align
        :clip-style
        @size="natural = $event"
        @unavailable="emit('unavailable')"
        @shown.once="emit('shown')"
      />
    </CompareDivider>
    <slot />
    <span
      aria-hidden="true"
      class="pointer-events-none absolute bottom-1.5 left-1.5 rounded-sm bg-black/60 px-1.5 py-0.5 text-xs text-white"
      >{{ beforeLabel }}</span
    >
    <span
      aria-hidden="true"
      class="pointer-events-none absolute right-1.5 bottom-1.5 rounded-sm bg-black/60 px-1.5 py-0.5 text-xs text-white"
      >{{ afterLabel }}</span
    >
  </div>
</template>
