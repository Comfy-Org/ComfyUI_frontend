<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

const { accent, size = 'md' } = defineProps<{
  /** Leading-edge color, e.g. `border-l-success`. Without it there is no stripe. */
  accent?: string
  size?: 'sm' | 'md'
}>()
</script>

<template>
  <div
    :class="
      cn(
        'pointer-events-auto relative flex items-center rounded-lg border bg-background shadow-md',
        size === 'sm' ? 'gap-3 py-1.5 pr-2 pl-3' : 'gap-12 p-4',
        accent && ['border-l-4', accent],
      )
    "
  >
    <div class="flex min-w-0 items-center gap-2">
      <slot name="icon" />
      <div class="flex min-w-0 flex-col text-sm wrap-break-word">
        <span class="font-medium text-foreground">
          <slot name="title" />
        </span>
        <span v-if="$slots.description" class="text-muted-foreground">
          <slot name="description" />
        </span>
      </div>
    </div>
    <slot name="actions" />
  </div>
</template>
