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
  queued: 'icon-[lucide--ellipsis] text-muted-foreground',
  working:
    'icon-[lucide--loader-circle] text-muted-foreground motion-safe:animate-spin',
  done: 'icon-[lucide--check] text-foreground',
  needsYou: 'icon-[lucide--astroid] text-foreground',
  failed: 'icon-[lucide--astroid] text-foreground'
}

const DOT: Record<SnippetStatus, string | undefined> = {
  queued: undefined,
  working: undefined,
  done: 'bg-foreground',
  needsYou: 'bg-warning',
  failed: 'bg-destructive'
}
</script>

<template>
  <div
    data-testid="canvas-snippet-badge"
    :data-status="status"
    :data-count="count"
    class="pointer-events-auto relative floating-panel motion-safe:animate-in motion-safe:fade-in"
  >
    <Button
      variant="muted-textonly"
      :aria-label="label"
      :aria-expanded="expanded"
      :class="cn('min-w-8', expanded && 'bg-accent')"
      @click="emit('open')"
    >
      <span v-if="count > 1" class="text-xs font-medium text-foreground">{{
        count
      }}</span>
      <i v-else aria-hidden="true" :class="ICON[status]" />
    </Button>
    <span
      v-if="
        (count > 1 || status === 'needsYou' || status === 'failed') &&
        DOT[status]
      "
      aria-hidden="true"
      :class="
        cn(
          'absolute -top-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-background',
          DOT[status]
        )
      "
    />
  </div>
</template>
