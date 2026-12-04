<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'

import Button from '@comfyorg/design-system/button/Button'

import type { PinStatus } from '@/workbench/extensions/agent/proto/des1270'

const {
  status,
  pinStyle = 'bubble',
  count = 1,
  label,
  taskBadge = false
} = defineProps<{
  status: PinStatus
  pinStyle?: 'bubble' | 'buttonDot'
  count?: number
  label: string
  taskBadge?: boolean
}>()
const emit = defineEmits<{ open: [] }>()

const DOT: Partial<Record<PinStatus, string>> = {
  waiting: 'bg-warning',
  done: 'bg-success',
  failed: 'bg-destructive'
}
const working = computed(() => status === 'working' && count === 1)
const checked = computed(() => taskBadge && status === 'done' && count === 1)
const dot = computed(() => (checked.value ? undefined : DOT[status]))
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
        pinStyle === 'bubble' ? 'rounded-full rounded-bl-none' : 'rounded-lg'
      )
    "
    @click="emit('open')"
  >
    <span v-if="count > 1" class="text-xs font-medium">{{ count }}</span>
    <i
      v-else-if="working && taskBadge"
      aria-hidden="true"
      class="icon-[lucide--astroid] text-primary motion-safe:animate-pulse"
    />
    <i
      v-else-if="working"
      aria-hidden="true"
      class="icon-[lucide--loader-circle] text-muted-foreground motion-safe:animate-spin"
    />
    <i
      v-else-if="checked"
      aria-hidden="true"
      data-testid="canvas-agent-pin-check"
      class="icon-[lucide--check] text-success"
    />
    <i v-else aria-hidden="true" class="icon-[lucide--astroid]" />
    <span
      v-if="dot"
      aria-hidden="true"
      data-testid="canvas-agent-pin-dot"
      :class="
        cn(
          'absolute -top-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-background',
          dot
        )
      "
    />
  </Button>
</template>
