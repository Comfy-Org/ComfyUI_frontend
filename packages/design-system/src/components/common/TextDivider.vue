<template>
  <div data-slot="text-divider" class="flex items-center">
    <span v-if="position === 'left'" class="mr-2 shrink-0">{{ text }}</span>
    <div
      role="separator"
      :class="
        cn(
          'grow border-0 border-t',
          type === 'dashed' && 'border-dashed',
          type === 'dotted' && 'border-dotted',
        )
      "
    />
    <span v-if="position === 'right'" class="ml-2 shrink-0">{{ text }}</span>
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

const {
  text,
  position = 'left',
  type = 'solid',
} = defineProps<{
  text: string
  position?: 'left' | 'right'
  type?: 'solid' | 'dashed' | 'dotted'
}>()
</script>
