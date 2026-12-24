<template>
  <div
    :class="
      cn(
        'absolute top-0 left-0',
        !comesFromEdge &&
          'animate-in duration-150 fade-in-0 motion-reduce:animate-none',
      )
    "
    data-testid="agent-cursor"
  >
    <div
      ref="pointer"
      class="absolute top-0 left-0 size-6"
      :style="{ color: agent.color.cursor }"
      data-testid="agent-cursor-pointer"
    >
      <i-comfy:pointer-filled
        class="size-full [&_path]:stroke-background"
        aria-hidden="true"
      />
    </div>
    <div
      ref="label"
      class="absolute top-0 left-0 w-max"
      data-testid="agent-cursor-label"
    >
      <Tag
        shape="rounded"
        :label="agent.name"
        class="max-w-none border border-background"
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

import type { CursorCrossing, Point, ScreenRect } from './agentEditGeometry'
import { placeCrossing, placeCursor } from './agentEditGeometry'

const { agent, tip, crossing, areas } = defineProps<{
  agent: EditingAgent
  tip: Point
  crossing: CursorCrossing | null
  areas: readonly ScreenRect[]
}>()

const comesFromEdge = crossing !== null
const pointer = useTemplateRef<HTMLElement>('pointer')
const label = useTemplateRef<HTMLElement>('label')
const { setTransform: movePointer } = useCompositedTransform(pointer)
const { setTransform: moveLabel } = useCompositedTransform(label)
const { width, height } = useElementSize(label)
const place = computed(() => {
  const size = { width: width.value, height: height.value }
  return crossing
    ? placeCrossing(tip, crossing, size, areas)
    : placeCursor(tip, size, areas)
})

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
