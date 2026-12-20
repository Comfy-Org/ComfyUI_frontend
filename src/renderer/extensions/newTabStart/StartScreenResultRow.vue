<template>
  <Button
    :id="optionId"
    variant="textonly"
    size="unset"
    :class="
      cn(
        'group/row flex h-auto w-full items-center justify-start gap-3 rounded-lg py-1.5 pr-2 pl-1.5 text-left text-sm font-normal whitespace-normal',
        active
          ? 'bg-foreground/12 hover:bg-foreground/12'
          : 'hover:bg-foreground/8',
        !plain && 'min-h-12.5',
        busy && 'pointer-events-none opacity-60',
      )
    "
    :aria-busy="busy"
    :data-active="active || undefined"
    :role="optionId ? 'option' : undefined"
    :aria-selected="optionId ? active : undefined"
    :tabindex="optionId ? -1 : undefined"
    @click="emit('select')"
    @mousemove="emit('hover')"
  >
    <span
      :class="
        cn(
          'relative flex shrink-0 items-center justify-center overflow-hidden rounded-md text-muted-foreground',
          plain ? 'size-6' : 'size-9',
          leadingClass,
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

const {
  active = false,
  busy = false,
  plain = false,
  showEnter = true,
  leadingClass,
  optionId,
} = defineProps<{
  active?: boolean
  busy?: boolean
  plain?: boolean
  showEnter?: boolean
  leadingClass?: string
  optionId?: string
}>()

const emit = defineEmits<{ select: []; hover: [] }>()
</script>
