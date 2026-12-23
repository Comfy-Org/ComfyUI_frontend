<template>
  <div
    class="absolute top-0 left-0 animate-in duration-150 fade-in-0 motion-reduce:animate-none"
    data-testid="agent-cursor"
  >
    <div
      ref="pointer"
      class="absolute top-0 left-0 size-6"
      :style="{ color: agent.color.cursor }"
      data-testid="agent-cursor-pointer"
    >
      <i-comfy:pointer-filled class="size-full" aria-hidden="true" />
    </div>
    <div
      ref="label"
      class="absolute top-0 left-0 w-max"
      data-testid="agent-cursor-label"
    >
      <Tag
        shape="rounded"
        :label="agent.name"
        class="max-w-none border border-charcoal-800"
        :style="{
          backgroundColor: agent.color.cursor,
          color: agent.color.label,
        }"
      >
        <template #icon>
          <i :class="cn(agent.icon, 'size-3.5 shrink-0')" aria-hidden="true" />
        </template>
      </Tag>
    </div>
  </div>
</template>

<script setup lang="ts">
import Tag from '@comfyorg/design-system/chip/Tag'
import { cn } from '@comfyorg/tailwind-utils'
import { useElementSize } from '@vueuse/core'
import { computed, useTemplateRef, watch } from 'vue'

import { useCompositedTransform } from '@/renderer/core/layout/transform/useCompositedTransform'
import type { EditingAgent } from '@/stores/agentHighlightStore'

import type { Point, ScreenRect } from './agentEditGeometry'
import { placeCursor } from './agentEditGeometry'

const { agent, tip, areas } = defineProps<{
  agent: EditingAgent
  tip: Point
  areas: readonly ScreenRect[]
}>()

const pointer = useTemplateRef<HTMLElement>('pointer')
const label = useTemplateRef<HTMLElement>('label')
const { setTransform: movePointer } = useCompositedTransform(pointer)
const { setTransform: moveLabel } = useCompositedTransform(label)
const { width, height } = useElementSize(label)
const place = computed(() =>
  placeCursor(tip, { width: width.value, height: height.value }, areas),
)

watch(
  [place, pointer],
  ([place]) => {
    movePointer(translateTo(place.pointer))
    moveLabel(translateTo(place.label))
  },
  { immediate: true, flush: 'post' },
)

function translateTo({ x, y }: Point): string {
  return `translate(${x}px, ${y}px)`
}
</script>
