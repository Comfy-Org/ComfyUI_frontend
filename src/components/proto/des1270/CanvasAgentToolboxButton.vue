<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { isLGraphNode } from '@/utils/litegraphUtil'
import {
  composerFor,
  options
} from '@/workbench/extensions/agent/proto/des1270'

import { useCanvasAgentComposer } from './useCanvasAgentComposer'

const { t } = useI18n()
const canvasStore = useCanvasStore()
const { openFor, close } = useCanvasAgentComposer()

const nodes = computed(() => canvasStore.selectedItems.filter(isLGraphNode))
const open = computed(() => composerFor.value !== null)
const root = useTemplateRef<HTMLElement>('root')

function onClick(): void {
  if (open.value) return close()
  openFor(nodes.value, root.value?.parentElement?.offsetWidth)
}
</script>

<template>
  <div v-if="nodes.length" ref="root">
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
  </div>
</template>
