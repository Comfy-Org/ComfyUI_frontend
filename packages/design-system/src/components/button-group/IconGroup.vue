<template>
  <div
    data-slot="icon-group"
    :class="
      cn(
        'flex shrink-0 cursor-pointer items-center justify-center rounded-lg border-none bg-secondary p-0 shadow-sm outline-hidden transition-all duration-200',
        backgroundClass,
      )
    "
  >
    <slot></slot>
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

const { backgroundClass } = defineProps<{
  backgroundClass?: string
}>()
</script>
