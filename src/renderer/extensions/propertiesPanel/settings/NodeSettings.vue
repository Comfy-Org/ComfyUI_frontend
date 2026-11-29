<template>
  <div :key="revision" class="space-y-4 text-sm text-muted-foreground">
    <SetNodeState
      v-if="modeNodes.length > 0"
      :nodes="modeNodes"
      @changed="handleChanged"
    />
    <SetNodeColor :nodes @changed="handleChanged" />
    <SetPinned :nodes @changed="handleChanged" />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import SetNodeColor from './SetNodeColor.vue'
import SetNodeState from './SetNodeState.vue'
import SetPinned from './SetPinned.vue'

type SettingsTarget = Pick<
  LGraphNode,
  'getColorOption' | 'setColorOption' | 'pinned' | 'pin'
>

const { nodes, modeNodes = [] } = defineProps<{
  nodes: SettingsTarget[]
  modeNodes?: Pick<LGraphNode, 'mode'>[]
}>()

const canvasStore = useCanvasStore()
const revision = ref(0)

function handleChanged() {
  revision.value++
  canvasStore.canvas?.setDirty(true, true)
}
</script>
