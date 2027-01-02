<script setup lang="ts">
import { SliderRoot, SliderThumb } from 'reka-ui'
import { computed } from 'vue'

const { label, imagePosition } = defineProps<{
  label: string
  imagePosition?: number
}>()
const position = defineModel<number>({ default: 50 })
const emit = defineEmits<{ dragged: [] }>()
let dragStart: { pointerId: number; x: number } | null = null

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  dragStart = { pointerId: event.pointerId, x: event.clientX }
}

function onPointerMove(event: PointerEvent) {
  if (dragStart?.pointerId === event.pointerId && dragStart.x !== event.clientX)
    emit('dragged')
}

function onPointerEnd(event: PointerEvent) {
  if (dragStart?.pointerId === event.pointerId) dragStart = null
}

const clipStyle = computed(() => ({
  clipPath: `inset(0 ${100 - (imagePosition ?? position.value)}% 0 0)`,
}))
const slider = computed({
  get: () => [position.value],
  set: ([value]) => {
    if (value !== undefined) position.value = value
  },
})

function onKeydown(event: KeyboardEvent) {
  const direction =
    event.key === 'ArrowLeft' || event.key === 'ArrowDown'
      ? -1
      : event.key === 'ArrowRight' || event.key === 'ArrowUp'
        ? 1
        : 0
  if (!direction) return
  event.preventDefault()
  event.stopPropagation()
  position.value = Math.min(100, Math.max(0, position.value + direction * 5))
}
</script>

<template>
  <SliderRoot
    v-model="slider"
    data-slot="compare-divider"
    :min="0"
    :max="100"
    :step="0.1"
    thumb-alignment="overflow"
    class="pointer-events-none absolute inset-0 select-none"
    @pointerdown.capture="onPointerDown"
    @pointermove.capture="onPointerMove"
    @pointerup="onPointerEnd"
    @pointercancel="onPointerEnd"
    @lostpointercapture="onPointerEnd"
  >
    <slot :clip-style="clipStyle" />
    <SliderThumb
      :aria-label="label"
      :aria-valuetext="`${Math.round(position)}%`"
      class="pointer-events-auto top-0 bottom-0 z-10 flex w-6 cursor-ew-resize touch-none justify-center outline-none focus-visible:[&>span]:ring-2 focus-visible:[&>span]:ring-white"
      @keydown="onKeydown"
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
</template>
