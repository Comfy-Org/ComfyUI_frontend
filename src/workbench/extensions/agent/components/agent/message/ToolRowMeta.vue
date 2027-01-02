<script setup lang="ts">
import ToolElapsed from './ToolElapsed.vue'

const { count, runningSinceMs } = defineProps<{
  count: number
  runningSinceMs?: number
}>()
</script>

<template>
  <span v-if="count > 1" class="mt-0.5 shrink-0 text-xs text-muted-foreground"
    >×{{ count }}</span
  >
  <ToolElapsed
    v-if="runningSinceMs !== undefined"
    :started-at-ms="runningSinceMs"
  />
</template>
