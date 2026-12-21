<template>
  <i
    v-if="run.status === 'running'"
    class="icon-[lucide--circle] size-3.5 text-muted-foreground"
    data-testid="queue-status-row-running-icon"
    aria-hidden
  />
  <i
    v-else-if="run.held"
    class="icon-[lucide--hourglass] size-3.5 text-muted-foreground"
    aria-hidden
  />
  <i
    v-else-if="run.status === 'notPutBack'"
    class="icon-[lucide--triangle-alert] text-warning"
    data-testid="queue-status-row-not-put-back-icon"
    aria-hidden
  />
  <i
    v-else-if="run.status === 'failed'"
    class="icon-[lucide--circle-alert] text-destructive"
    aria-hidden
  />
  <span v-else class="size-1.5 rounded-full bg-muted-foreground" aria-hidden />
</template>

<script setup lang="ts">
import type { RunRow } from './queueStatusTypes'

const { run } = defineProps<{ run: RunRow }>()
</script>
