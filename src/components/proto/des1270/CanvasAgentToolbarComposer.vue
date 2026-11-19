<script setup lang="ts">
import { useTemplateRef } from 'vue'

import { composerFor } from '@/workbench/extensions/agent/proto/des1270'

import CanvasAgentComposer from './CanvasAgentComposer.vue'
import {
  useCanvasAgentComposer,
  useKeepInCanvas
} from './useCanvasAgentComposer'
import { useCanvasClickOutside } from './useCanvasClickOutside'

const { close, send } = useCanvasAgentComposer()
const el = useTemplateRef<HTMLElement>('el')
useCanvasClickOutside(el, close)
useKeepInCanvas(() => el.value?.closest<HTMLElement>('.selection-toolbox'))
</script>

<template>
  <div ref="el" data-testid="canvas-agent-toolbar-composer">
    <CanvasAgentComposer
      bare
      :from-width="composerFor?.fromWidth"
      @send="send"
      @close="close"
    />
  </div>
</template>
