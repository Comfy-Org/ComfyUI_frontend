<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'

import Button from '@comfyorg/design-system/button/Button'

import type { PinStatus } from '@/workbench/extensions/agent/proto/des1270'

const {
  status,
  pinStyle = 'bubble',
  side = 'inside',
  count = 1,
  label
} = defineProps<{
  status: PinStatus
  pinStyle?: 'bubble' | 'button'
  side?: 'inside' | 'outside'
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
        pinStyle === 'bubble'
          ? cn(
              'rounded-full',
              side === 'inside' ? 'rounded-br-none' : 'rounded-bl-none'
            )
          : cn('rounded-lg', RING[status])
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
    <i v-else aria-hidden="true" class="icon-[lucide--sparkle]" />
    <span
      v-if="pinStyle === 'bubble' && DOT[status]"
      aria-hidden="true"
      :class="
        cn(
          'absolute -top-0.5 size-2.5 rounded-full ring-2 ring-background',
          side === 'inside' ? '-left-0.5' : '-right-0.5',
          DOT[status]
        )
      "
    />
  </Button>
</template>
