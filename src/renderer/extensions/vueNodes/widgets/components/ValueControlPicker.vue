<script setup lang="ts">
import { PopoverArrow, PopoverRoot, PopoverTrigger } from 'reka-ui'

import PopoverContent from '@comfyorg/design-system/popover/PopoverContent'
import type { ValueControlMode } from '@/core/graph/widgets/controlWidget'

import ValueControlPopover from './ValueControlPopover.vue'

const { modes } = defineProps<{
  modes: ValueControlMode[]
}>()

const mode = defineModel<ValueControlMode>()
</script>

<template>
  <PopoverRoot>
    <PopoverTrigger as-child>
      <slot />
    </PopoverTrigger>
    <PopoverContent
      align="start"
      :side-offset="5"
      dismiss-on-viewport-change
      class="w-auto overflow-visible rounded-lg border-border/50 p-2 shadow-sm"
    >
      <ValueControlPopover v-model="mode" :modes />
      <PopoverArrow class="fill-background stroke-border/50" />
    </PopoverContent>
  </PopoverRoot>
</template>
