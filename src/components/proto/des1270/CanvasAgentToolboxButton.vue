<script setup lang="ts">
import { onClickOutside } from '@vueuse/core'
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { isLGraphNode } from '@/utils/litegraphUtil'
import {
  composerFor,
  options
} from '@/workbench/extensions/agent/proto/des1270'

import CanvasAgentComposer from './CanvasAgentComposer.vue'
import {
  useCanvasAgentComposer,
  useKeepInCanvas
} from './useCanvasAgentComposer'

const { t } = useI18n()
const canvasStore = useCanvasStore()
const { openFor, close, send } = useCanvasAgentComposer()

const nodes = computed(() => canvasStore.selectedItems.filter(isLGraphNode))
const open = computed(() => composerFor.value !== null)
const dropdown = computed(
  () => open.value && options.value.composerOpens === 'dropdown'
)

const root = useTemplateRef<HTMLElement>('root')
const popover = useTemplateRef<HTMLElement>('popover')
onClickOutside(popover, close, {
  ignore: ['[data-testid="canvas-agent-toolbar-button"]']
})
useKeepInCanvas(() => popover.value)

function onClick(): void {
  if (open.value) return close()
  openFor(nodes.value, root.value?.parentElement?.offsetWidth)
}
</script>

<template>
  <div v-if="nodes.length" ref="root" class="relative">
    <Button
      :variant="options.toolbarFill === 'white' ? 'inverted' : 'muted-textonly'"
      :tooltip="t('agent.canvas.ask')"
      :aria-label="t('agent.canvas.ask')"
      :aria-expanded="open"
      data-testid="canvas-agent-toolbar-button"
      @click="onClick"
    >
      <i aria-hidden="true" class="icon-[lucide--sparkle]" />
    </Button>
    <div
      v-if="dropdown"
      class="absolute top-full left-1/2 mt-3 -translate-x-1/2"
    >
      <div ref="popover">
        <CanvasAgentComposer @send="send" @close="close" />
      </div>
    </div>
  </div>
</template>
