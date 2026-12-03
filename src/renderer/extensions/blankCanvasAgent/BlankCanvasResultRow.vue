<template>
  <Button
    ref="rowRef"
    variant="textonly"
    size="unset"
    :class="
      cn(
        resultRowClass,
        'group/row',
        !plain && rowStates.minHeight,
        // In the results menu the highlight follows the pointer, so there is
        // one state; elsewhere rows show a lighter fill on hover. The fills
        // come from useRowStates, which explains the tokens.
        followsPointer ? 'hover:bg-transparent' : rowStates.hover,
        active && rowStates.active,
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
        cn(resultRowLeadingClass(plain), !plain && rowStates.tile, leadingClass)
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
    <span
      v-if="label"
      class="shrink-0 text-xs text-muted-foreground"
      data-testid="blank-canvas-result-label"
    >
      {{ label }}
    </span>
    <Badge
      v-if="active"
      variant="outline"
      class="text-muted-foreground"
      aria-hidden="true"
    >
      <i class="icon-[lucide--corner-down-left] size-3" />
    </Badge>
  </Button>
</template>

<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'

import { useRowStates } from './prototype/rowStates'
import { resultRowClass, resultRowLeadingClass } from './resultRowStyles'

const {
  active = false,
  busy = false,
  plain = false,
  followsPointer = false,
  leadingClass,
  label
} = defineProps<{
  active?: boolean
  busy?: boolean
  plain?: boolean
  followsPointer?: boolean
  /** Overrides the leading tile's look, such as the dashed Start from scratch tile. */
  leadingClass?: string
  label?: string
}>()

const emit = defineEmits<{ select: []; hover: [] }>()

const rowStates = useRowStates()

const rowRef = useTemplateRef<InstanceType<typeof Button>>('rowRef')
watch(
  () => active,
  (isActive) => {
    if (isActive) rowRef.value?.$el?.scrollIntoView?.({ block: 'nearest' })
  }
)
</script>
