<template>
  <RunCapacityPanel
    v-if="capacity"
    :capacity
    :queued="queueStore.pendingTasks.length"
    :note-only
  />
</template>

<script setup lang="ts">
import { defineAsyncComponent } from 'vue'

import { useRunCapacity } from '@/platform/queue/components/capacity/useRunCapacity'
import { useQueueStore } from '@/platform/queue/stores/queueStore'

const RunCapacityPanel = defineAsyncComponent(
  () => import('./RunCapacityPanel.vue'),
)

const { noteOnly } = defineProps<{
  noteOnly?: boolean
}>()

const queueStore = useQueueStore()
const capacity = useRunCapacity()
</script>
