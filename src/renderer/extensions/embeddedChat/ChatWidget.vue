<script setup lang="ts">
import { computed, watch } from 'vue'

import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useNodeDataStore } from '@/stores/nodeDataStore'

import ChatConversation from './ChatConversation.vue'
import { useChatSessionStore } from './chatSessionStore'

const { nodeId } = defineProps<{ nodeId: NodeId }>()
const canvas = useCanvasStore()
const nodes = useNodeDataStore()
const sessions = useChatSessionStore()
const root = computed(() => canvas.currentGraph?.rootGraph)
const owner = computed(() => root.value && nodes.getNode(root.value.id, nodeId))
watch(
  [root, owner],
  ([graph, node]) => {
    if (graph && node) sessions.openSession(graph, node.id)
  },
  { immediate: true }
)
const session = computed(
  () => root.value && sessions.getSession(root.value.id, nodeId)
)
</script>

<template>
  <ChatConversation v-if="session" :key="session.identity" :session />
</template>
