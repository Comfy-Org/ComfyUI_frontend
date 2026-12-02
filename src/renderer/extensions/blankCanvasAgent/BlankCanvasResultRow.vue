<template>
  <Button
    ref="rowRef"
    variant="textonly"
    size="unset"
    :class="
      cn(
        resultRowClass,
        'group/row hover:bg-secondary/50',
        active && 'bg-secondary',
        busy && 'pointer-events-none opacity-60'
      )
    "
    :aria-busy="busy"
    :data-active="active || undefined"
    @click="emit('select')"
  >
    <span :class="resultRowLeadingClass(plain)" aria-hidden="true">
      <slot name="leading" />
    </span>
    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
      <span
        :class="
          cn(
            'truncate text-sm text-foreground',
            titleWeight === 'medium' ? 'font-medium' : 'font-normal'
          )
        "
      >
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

import { usePrototypeStates } from './prototype/prototypeStates'
import { resultRowClass, resultRowLeadingClass } from './resultRowStyles'

const {
  active = false,
  busy = false,
  plain = false,
  label
} = defineProps<{
  active?: boolean
  busy?: boolean
  plain?: boolean
  label?: string
}>()

const { titleWeight } = usePrototypeStates()

const emit = defineEmits<{ select: [] }>()

const rowRef = useTemplateRef<InstanceType<typeof Button>>('rowRef')
watch(
  () => active,
  (isActive) => {
    if (isActive) rowRef.value?.$el?.scrollIntoView?.({ block: 'nearest' })
  }
)
</script>
