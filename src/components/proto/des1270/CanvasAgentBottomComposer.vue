<script setup lang="ts">
import { useRafFn } from '@vueuse/core'
import { nextTick, ref, useTemplateRef, watch } from 'vue'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { composerFor } from '@/workbench/extensions/agent/proto/des1270'

import CanvasAgentComposer from './CanvasAgentComposer.vue'
import { bottomComposerSpan } from './canvasAgentGeometry'
import { useCanvasAgentComposer } from './useCanvasAgentComposer'
import { useCanvasClickOutside } from './useCanvasClickOutside'

const canvasStore = useCanvasStore()
const lg = canvasStore.getCanvas()
const { close, send } = useCanvasAgentComposer()

const box = ref({ left: 0, width: 0, bottom: 8 })
useRafFn(() => {
  const canvas = lg.canvas.getBoundingClientRect()
  const dock = document
    .querySelector('[data-testid="docked-agent-panel"]')
    ?.getBoundingClientRect()
  const right = dock?.width ? Math.min(canvas.right, dock.left) : canvas.right
  const sidebar = document
    .querySelector('[data-testid="side-toolbar"]')
    ?.getBoundingClientRect()
  const left = sidebar?.width
    ? Math.max(canvas.left, sidebar.right)
    : canvas.left
  const toolbar = document
    .querySelector('[data-testid="zoom-controls-button"]')
    ?.closest('[role="toolbar"]')
    ?.getBoundingClientRect()
  const span = bottomComposerSpan({ left, right }, toolbar?.left)
  box.value = {
    ...span,
    bottom: toolbar ? window.innerHeight - toolbar.bottom : 8
  }
})

const root = useTemplateRef<HTMLElement>('root')
const composer = useTemplateRef<{ focus: () => void }>('composer')
useCanvasClickOutside(
  root,
  close,
  '[data-testid="canvas-agent-toolbar-button"], [data-testid="canvas-agent-button"]'
)
watch(composerFor, async (open) => {
  if (!open) return
  await nextTick()
  composer.value?.focus()
})
</script>

<template>
  <div
    v-if="composerFor"
    ref="root"
    data-testid="canvas-agent-bottom-composer"
    class="pointer-events-auto fixed floating-panel"
    :style="{
      left: `${box.left}px`,
      width: `${box.width}px`,
      bottom: `${box.bottom}px`
    }"
  >
    <CanvasAgentComposer ref="composer" bare fill @send="send" @close="close" />
  </div>
</template>
