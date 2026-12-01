<template>
  <Button
    ref="rowRef"
    variant="textonly"
    size="unset"
    :class="
      cn(
        'h-auto w-full justify-start gap-3 rounded-md px-2 py-1.5 text-left font-normal whitespace-normal hover:bg-secondary/50',
        active && 'bg-secondary/50',
        busy && 'pointer-events-none opacity-60'
      )
    "
    :aria-busy="busy"
    @click="emit('select')"
  >
    <span
      class="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-secondary"
      aria-hidden="true"
    >
      <slot name="leading" />
    </span>
    <span class="flex min-w-0 flex-1 flex-col">
      <span class="truncate text-sm text-foreground">
        <slot name="title" />
      </span>
      <span
        v-if="$slots.subtitle"
        class="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground"
      >
        <slot name="subtitle" />
      </span>
    </span>
    <span
      v-if="active && hint"
      class="flex shrink-0 items-center gap-2 text-xs text-muted-foreground"
    >
      {{ hint }}
      <Badge variant="outline" aria-hidden="true">
        <i class="icon-[lucide--corner-down-left] size-3" />
      </Badge>
    </span>
  </Button>
</template>

<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'

const {
  active = false,
  busy = false,
  hint
} = defineProps<{
  active?: boolean
  busy?: boolean
  hint?: string
}>()

const emit = defineEmits<{ select: [] }>()

const rowRef = useTemplateRef<InstanceType<typeof Button>>('rowRef')
watch(
  () => active,
  (isActive) => {
    if (isActive) rowRef.value?.$el?.scrollIntoView?.({ block: 'nearest' })
  }
)
</script>
