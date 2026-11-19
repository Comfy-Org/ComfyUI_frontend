<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'

import Button from '@comfyorg/design-system/button/Button'

import type { PinStatus } from '@/workbench/extensions/agent/proto/des1270'

const {
  status,
  pinStyle = 'bubble',
  count = 1,
  label
} = defineProps<{
  status: PinStatus
  pinStyle?: 'bubble' | 'button' | 'buttonDot'
  count?: number
  label: string
}>()
const emit = defineEmits<{ open: [] }>()

const DOT: Partial<Record<PinStatus, string>> = {
  waiting: 'bg-warning',
  done: 'bg-success',
  failed: 'bg-destructive'
}
const RING: Partial<Record<PinStatus, string>> = {
  waiting: 'ring-2 ring-warning',
  done: 'ring-2 ring-success',
  failed: 'ring-2 ring-destructive'
}
const working = computed(() => status === 'working' && count === 1)
</script>

<template>
  <Button
    variant="secondary"
    size="unset"
    data-testid="canvas-agent-pin"
    :data-status="status"
    :data-count="count"
    :aria-label="label"
    :class="
      cn(
        'pointer-events-auto relative size-7 border border-border shadow-md',
        pinStyle === 'bubble' ? 'rounded-full rounded-bl-none' : 'rounded-lg',
        pinStyle === 'button' && RING[status]
      )
    "
    @click="emit('open')"
  >
    <span v-if="count > 1" class="text-xs font-medium">{{ count }}</span>
    <i
      v-else-if="working"
      aria-hidden="true"
      class="icon-[lucide--loader-circle] text-muted-foreground motion-safe:animate-spin"
    />
    <i v-else aria-hidden="true" class="icon-[lucide--astroid]" />
    <span
      v-if="pinStyle !== 'button' && DOT[status]"
      aria-hidden="true"
      data-testid="canvas-agent-pin-dot"
      :class="
        cn(
          'absolute -top-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-background',
          DOT[status]
        )
      "
    />
  </Button>
</template>
