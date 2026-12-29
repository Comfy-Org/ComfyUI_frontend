<template>
  <canvas
    ref="canvasRef"
    class="pointer-events-none absolute inset-0 size-full"
  />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'

const { canvas } = defineProps<{
  canvas: LGraphCanvas
}>()

const emit = defineEmits<{
  ready: [canvas: HTMLCanvasElement]
  dispose: []
}>()

const canvasRef = ref<HTMLCanvasElement | null>(null)

function matchMainCanvasSize(lgCanvas: LGraphCanvas) {
  const el = canvasRef.value
  if (!el) return

  const mainCanvas = lgCanvas.canvas
  if (el.width !== mainCanvas.width || el.height !== mainCanvas.height) {
    el.width = mainCanvas.width
    el.height = mainCanvas.height
    lgCanvas.setDirty(true)
  }
}

watch(
  () => canvas,
  (canvas, _, onCleanup) => {
    onCleanup(
      onCanvasFrame(canvas, 'update', () => matchMainCanvasSize(canvas)),
    )
  },
  { immediate: true },
)

onMounted(() => {
  if (canvasRef.value) emit('ready', canvasRef.value)
})

onBeforeUnmount(() => {
  emit('dispose')
})
</script>
