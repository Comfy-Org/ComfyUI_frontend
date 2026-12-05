<template>
  <div class="space-y-4 text-sm text-muted-foreground">
    <SetNodeState
      v-if="isNodes(targetNodes)"
      :nodes="targetNodes"
      @changed="handleChanged"
    />
    <SetNodeColor :nodes="targetNodes" @changed="handleChanged" />
    <SetPinned :nodes="targetNodes" @changed="handleChanged" />
  </div>
</template>

<script setup lang="ts">
import { shallowRef, watchEffect } from 'vue'

import type { LGraphGroup, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { isLGraphGroup } from '@/utils/litegraphUtil'

import SetNodeColor from './SetNodeColor.vue'
import SetNodeState from './SetNodeState.vue'
import SetPinned from './SetPinned.vue'

const props = defineProps<{
  nodes?: LGraphNode[] | LGraphGroup[]
}>()

const targetNodes = shallowRef<LGraphNode[] | LGraphGroup[]>([])
watchEffect(() => {
  if (props.nodes) {
    targetNodes.value = props.nodes
  } else {
    targetNodes.value = []
  }
})

const canvasStore = useCanvasStore()

function isNodes(nodes: LGraphNode[] | LGraphGroup[]): nodes is LGraphNode[] {
  return !nodes.some((node) => isLGraphGroup(node))
}

function handleChanged() {
  targetNodes.value = targetNodes.value.slice()

  canvasStore.canvas?.setDirty(true, true)
}
</script>
