<script setup lang="ts">
import { computed } from 'vue'

import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import ChatConversation from './ChatConversation.vue'
import { useChatSessionStore } from './useChatNode'

const { nodeId } = defineProps<{ nodeId: NodeId }>()
const canvas = useCanvasStore()
const sessions = useChatSessionStore()
const session = computed(() => {
  const root = canvas.rootGraphId
  if (root) return sessions.getController(root, nodeId)
})
</script>

<template>
  <ChatConversation v-if="session" :key="session.identity" :session />
</template>
