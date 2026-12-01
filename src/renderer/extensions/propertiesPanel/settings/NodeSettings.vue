<template>
  <div class="space-y-4 text-sm text-muted-foreground">
    <SetNodeState
      v-if="currentModeNodes.length > 0"
      :nodes="currentModeNodes"
      @changed="handleChanged"
    />
    <SetNodeColor :nodes="currentNodes" @changed="handleChanged" />
    <SetPinned :nodes="currentNodes" @changed="handleChanged" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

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

const currentNodes = computed(() => {
  void revision.value
  return [...nodes]
})
const currentModeNodes = computed(() => {
  void revision.value
  return [...modeNodes]
})

function handleChanged() {
  revision.value++
  canvasStore.canvas?.setDirty(true, true)
}
</script>
