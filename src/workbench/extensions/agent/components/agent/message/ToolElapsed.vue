<script setup lang="ts">
import { formatDuration } from '@comfyorg/shared-frontend-utils/formatUtil'
import { useNow } from '@vueuse/core'
import { computed } from 'vue'

const { startedAtMs } = defineProps<{ startedAtMs: number }>()

/** Most calls end well before this, so the timer never flashes past. */
const SHOW_AFTER_MS = 10_000

const now = useNow({ interval: 1000 })
const elapsedMs = computed(() => now.value.getTime() - startedAtMs)
</script>

<template>
  <span
    v-if="elapsedMs >= SHOW_AFTER_MS"
    class="mt-0.5 shrink-0 text-xs text-muted-foreground tabular-nums"
    >{{ formatDuration(elapsedMs) }}</span
  >
</template>
