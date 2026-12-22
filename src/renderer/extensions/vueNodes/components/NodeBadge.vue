<template>
  <div
    v-if="text || cssIcon"
    class="flex min-w-max items-center gap-1 rounded-sm bg-node px-1 py-0.5 text-xs"
    :style="{
      color: fgColor,
      backgroundColor: bgColor,
    }"
    @click="(e) => onClick?.(e)"
  >
    {{ text }}
    <i v-if="cssIcon" :class="cn('size-3.5', cssIcon)" />
  </div>
</template>
<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

import type { LGraphBadge } from '@/lib/litegraph/src/LGraphBadge'

export interface NodeBadgeProps {
  text: LGraphBadge['text']
  fgColor?: LGraphBadge['fgColor']
  bgColor?: LGraphBadge['bgColor']
  cssIcon?: string
  onClick?: (e: MouseEvent) => void
}

const {
  text,
  fgColor = 'currentColor',
  bgColor = '',
  cssIcon,
} = defineProps<NodeBadgeProps>()
</script>
