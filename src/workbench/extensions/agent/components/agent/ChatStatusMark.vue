<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

import type { PinStatus } from '@/workbench/extensions/agent/proto/des1270'

const { status } = defineProps<{ status?: PinStatus }>()

const STATUS_DOT: Partial<Record<PinStatus, string>> = {
  waiting: 'bg-warning',
  done: 'bg-success',
  failed: 'bg-destructive'
}
</script>

<template>
  <i
    v-if="status === 'working'"
    aria-hidden="true"
    data-testid="chat-history-status"
    class="icon-[lucide--loader-circle] size-3 text-muted-foreground motion-safe:animate-spin"
  />
  <span
    v-else-if="status && STATUS_DOT[status]"
    aria-hidden="true"
    data-testid="chat-history-status"
    :class="cn('size-2 shrink-0 rounded-full', STATUS_DOT[status])"
  />
</template>
