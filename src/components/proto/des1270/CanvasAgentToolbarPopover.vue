<script setup lang="ts">
import { useRafFn } from '@vueuse/core'
import { cn } from '@comfyorg/tailwind-utils'
import { ref, useTemplateRef } from 'vue'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import CanvasAgentComposer from './CanvasAgentComposer.vue'
import {
  useCanvasAgentComposer,
  useKeepInCanvas
} from './useCanvasAgentComposer'
import { useCanvasClickOutside } from './useCanvasClickOutside'

const GAP = 8

const { close, send } = useCanvasAgentComposer()
const lg = useCanvasStore().getCanvas()
const wrapper = useTemplateRef<HTMLElement>('wrapper')
const composer = useTemplateRef<HTMLElement>('composer')
const below = ref(false)

useCanvasClickOutside(
  composer,
  close,
  '[data-testid="canvas-agent-toolbar-button"]'
)
useKeepInCanvas(() => composer.value)
useRafFn(() => {
  const toolbar = wrapper.value?.parentElement?.getBoundingClientRect()
  const height = composer.value?.offsetHeight
  if (!toolbar || !height) return
  const tabs = document
    .querySelector('[data-testid="topbar-workflow-tabs"]')
    ?.getBoundingClientRect()
  const top = Math.max(lg.canvas.getBoundingClientRect().top, tabs?.bottom ?? 0)
  below.value = toolbar.top - GAP - height < top + GAP
})
</script>

<template>
  <div
    ref="wrapper"
    data-testid="canvas-agent-toolbar-popover"
    :data-side="below ? 'below' : 'above'"
    :class="
      cn(
        'absolute left-1/2 -translate-x-1/2',
        below ? 'top-full mt-2' : 'bottom-full mb-2'
      )
    "
  >
    <div ref="composer">
      <CanvasAgentComposer @send="send" @close="close" />
    </div>
  </div>
</template>
