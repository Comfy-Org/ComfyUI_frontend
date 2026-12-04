<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

import Button from '@comfyorg/design-system/button/Button'

import type { SnippetStatus } from '@/workbench/extensions/agent/canvasSnippets/canvasSnippetStore'

const {
  status,
  count = 1,
  label,
  expanded = false
} = defineProps<{
  status: SnippetStatus
  count?: number
  label: string
  expanded?: boolean
}>()
const emit = defineEmits<{ open: [] }>()

const ICON: Record<SnippetStatus, string> = {
  working:
    'icon-[lucide--loader-circle] text-muted-foreground motion-safe:animate-spin',
  done: 'icon-[lucide--check] text-success',
  needsYou: 'icon-[lucide--circle-help] text-warning',
  failed: 'icon-[lucide--circle-alert] text-destructive'
}
</script>

<template>
  <Button
    variant="secondary"
    size="unset"
    data-testid="canvas-snippet-badge"
    :data-status="status"
    :data-count="count"
    :aria-label="label"
    :aria-expanded="expanded"
    :class="
      cn(
        'pointer-events-auto relative size-7 rounded-full rounded-bl-none border border-border shadow-md motion-safe:animate-in motion-safe:fade-in',
        expanded && 'ring-2 ring-primary'
      )
    "
    @click="emit('open')"
  >
    <span v-if="count > 1" class="text-xs font-medium">{{ count }}</span>
    <i v-else aria-hidden="true" :class="ICON[status]" />
    <span
      v-if="count > 1"
      aria-hidden="true"
      :class="
        cn(
          'absolute -top-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-background',
          status === 'needsYou' && 'bg-warning',
          status === 'failed' && 'bg-destructive',
          status === 'done' && 'bg-success',
          status === 'working' && 'bg-muted-foreground'
        )
      "
    />
  </Button>
</template>
