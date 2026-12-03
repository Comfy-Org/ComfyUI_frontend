<template>
  <Button
    variant="textonly"
    size="unset"
    :class="
      cn(
        'group/row flex h-auto w-full items-center justify-start gap-3 rounded-lg py-1.5 pr-2 pl-1.5 text-left text-sm font-normal whitespace-normal',
        active ? 'bg-muted hover:bg-muted' : 'hover:bg-muted/50',
        busy && 'pointer-events-none opacity-60'
      )
    "
    :aria-busy="busy"
    :data-active="active || undefined"
    @click="emit('select')"
    @mouseenter="emit('hover')"
  >
    <span
      :class="
        cn(
          'relative flex shrink-0 items-center justify-center overflow-hidden rounded-md text-muted-foreground',
          plain ? 'size-6' : 'size-9',
          leadingClass
        )
      "
      aria-hidden="true"
    >
      <slot name="leading" />
    </span>
    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
      <span class="truncate text-sm text-foreground">
        <slot name="title" />
      </span>
      <span
        v-if="$slots.subtitle"
        class="truncate text-xs text-muted-foreground"
      >
        <slot name="subtitle" />
      </span>
    </span>
    <span
      v-if="$slots.trailing"
      class="shrink-0 text-xs text-muted-foreground tabular-nums"
    >
      <slot name="trailing" />
    </span>
    <Badge
      v-if="active && showEnter"
      variant="outline"
      class="text-muted-foreground"
      aria-hidden="true"
      data-testid="new-tab-start-enter-badge"
    >
      <i class="icon-[lucide--corner-down-left] size-3" />
    </Badge>
  </Button>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'

/**
 * One row of the start screen: a 36px tile, a title, and an optional
 * second line. In the results menu `active` is the one highlight, which
 * follows the pointer and the arrow keys and shows the Enter badge.
 */
const {
  active = false,
  busy = false,
  plain = false,
  showEnter = true,
  leadingClass
} = defineProps<{
  active?: boolean
  busy?: boolean
  /** A bare 24px icon instead of a tile, for the agent footer. */
  plain?: boolean
  showEnter?: boolean
  leadingClass?: string
}>()

const emit = defineEmits<{ select: []; hover: [] }>()
</script>
