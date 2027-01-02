<template>
  <th
    data-slot="table-head"
    scope="col"
    :class="
      cn(
        'h-10 px-2 text-left align-middle font-normal whitespace-nowrap text-muted-foreground',
        className,
      )
    "
  >
    <slot />
  </th>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import type { HTMLAttributes } from 'vue'

const { class: className } = defineProps<{ class?: HTMLAttributes['class'] }>()
</script>
