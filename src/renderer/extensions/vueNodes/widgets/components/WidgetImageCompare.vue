<template>
  <div class="flex size-full min-h-32 flex-col overflow-hidden">
    <div
      v-if="showBatchNav"
      class="flex shrink-0 justify-between px-2 py-1"
      data-testid="batch-nav"
    >
      <BatchNavigation
        v-model="beforeIndex"
        :count="beforeImages.length"
        data-testid="before-batch"
      >
        <template #label>{{ $t('imageCompare.batchLabelA') }}</template>
      </BatchNavigation>
      <div v-if="beforeImages.length <= 1" />

      <BatchNavigation
        v-model="afterIndex"
        :count="afterImages.length"
        data-testid="after-batch"
      >
        <template #label>{{ $t('imageCompare.batchLabelB') }}</template>
      </BatchNavigation>
    </div>

    <div
      v-if="beforeImage || afterImage"
      ref="viewport"
      data-media-overlay
      data-testid="image-compare-viewport"
      class="relative min-h-0 flex-1 overflow-hidden rounded-lg bg-node py-4"
      @pointermove.passive="onPointerMove"
    >
      <img
        v-if="afterImage"
        :src="afterImage"
        :alt="$t('imageCompare.afterAlt')"
        draggable="false"
        class="absolute inset-0 size-full object-contain"
      />

      <img
        v-if="beforeImage"
        :src="beforeImage"
        :alt="$t('imageCompare.beforeAlt')"
        draggable="false"
        class="absolute inset-0 size-full object-contain"
        :style="
          hasCompareImages
            ? { clipPath: `inset(0 ${100 - sliderPosition}% 0 0)` }
            : undefined
        "
      />

      <div
        v-if="hasCompareImages"
        class="pointer-events-none absolute top-0 z-10 h-full w-6"
        :style="{ left: `${sliderPosition}%` }"
        role="presentation"
      >
        <div
          class="absolute top-0 h-[calc(50%-var(--spacing)*3)] w-0.25 bg-white/30 backdrop-blur-sm"
        />
        <div
          class="absolute top-1/2 size-6 -translate-1/2 rounded-full border-2 bg-white/30 shadow-lg backdrop-blur-sm"
        />
        <div
          class="absolute bottom-0 h-[calc(50%-var(--spacing)*3)] w-0.25 bg-white/30 backdrop-blur-sm"
        />
      </div>
    </div>

    <div
      v-else
      class="flex min-h-0 flex-1 items-center justify-center"
      data-testid="image-compare-empty"
    >
      {{ $t('imageCompare.noImages') }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'

import { useImageCompareImages } from '@/renderer/extensions/vueNodes/widgets/composables/useImageCompareImages'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { useWidgetHostNode } from '@/renderer/extensions/vueNodes/widgets/composables/useWidgetHostNode'
import { widgetNodeLocatorId } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

import BatchNavigation from './BatchNavigation.vue'

const { widgetId, nodeId } = defineProps<{
  widgetId: WidgetId
  nodeId: NodeId
}>()

const node = useWidgetHostNode(
  () => nodeId,
  () => widgetNodeLocatorId(widgetId)
)

const { beforeImages, afterImages } = useImageCompareImages(node, nodeId)

const viewport = useTemplateRef('viewport')
const sliderPosition = ref(50)
const beforeIndex = ref(0)
const afterIndex = ref(0)

function updateSlider(clientX: number, left: number, width: number) {
  if (width > 0) {
    sliderPosition.value = Math.max(
      0,
      Math.min(100, ((clientX - left) / width) * 100)
    )
  }
}

function onPointerMove(event: PointerEvent) {
  if (event.pointerType === 'touch' || !viewport.value) return
  const { left, width } = viewport.value.getBoundingClientRect()
  updateSlider(event.clientX, left, width)
}

watch(viewport, (element, _, onCleanup) => {
  const target = element?.ownerDocument.defaultView
  if (!element || !target) return

  const trackTouch = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (!touch) return
    const { left, right, top, bottom, width } = element.getBoundingClientRect()
    if (
      touch.clientX >= left &&
      touch.clientX <= right &&
      touch.clientY >= top &&
      touch.clientY <= bottom
    ) {
      updateSlider(touch.clientX, left, width)
    }
  }

  const controller = new AbortController()
  const options = { passive: true, capture: true, signal: controller.signal }
  target.addEventListener('touchstart', trackTouch, options)
  target.addEventListener('touchmove', trackTouch, options)
  onCleanup(() => controller.abort())
})

const showBatchNav = computed(
  () => beforeImages.value.length > 1 || afterImages.value.length > 1
)

watch(beforeImages, (images) => {
  if (beforeIndex.value >= images.length) beforeIndex.value = 0
})

watch(afterImages, (images) => {
  if (afterIndex.value >= images.length) afterIndex.value = 0
})

const beforeImage = computed(() => beforeImages.value[beforeIndex.value] ?? '')
const afterImage = computed(() => afterImages.value[afterIndex.value] ?? '')

const hasCompareImages = computed(() =>
  Boolean(beforeImage.value && afterImage.value)
)
</script>
