<script setup lang="ts">
import { computed } from 'vue'

import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import ChatConversation from './ChatConversation.vue'
import { useChatSessionStore } from './chatSessionStore'

const { nodeId } = defineProps<{ nodeId: NodeId }>()
const canvas = useCanvasStore()
const sessions = useChatSessionStore()
const root = computed(() => canvas.currentGraph?.rootGraph)
const session = computed(
  () => root.value && sessions.getSession(root.value.id, nodeId),
)
</script>

<template>
  <ChatConversation v-if="session" :key="session.identity" :session />
</template>
