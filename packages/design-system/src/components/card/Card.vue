<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import type { HTMLAttributes } from 'vue'

import type { CardVariants } from './card.variants'
import { cardVariants } from './card.variants'

const { class: className, surface } = defineProps<{
  class?: HTMLAttributes['class']
  surface?: CardVariants['surface']
}>()
</script>

<template>
  <div data-slot="card" :class="cn(cardVariants({ surface }), className)">
    <slot />
  </div>
</template>
