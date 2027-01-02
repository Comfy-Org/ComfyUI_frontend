<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import type { ToggleGroupRootEmits, ToggleGroupRootProps } from 'reka-ui'
import { ToggleGroupRoot, useForwardProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { provide, toRef } from 'vue'

import type { ToggleGroupVariants } from './toggleGroup.variants'
import {
  toggleGroupVariantKey,
  toggleGroupVariants,
} from './toggleGroup.variants'

interface Props extends ToggleGroupRootProps {
  class?: HTMLAttributes['class']
  variant?: ToggleGroupVariants['variant']
  allowEmpty?: boolean
}

const {
  class: className,
  variant = 'default',
  allowEmpty = true,
  ...restProps
} = defineProps<Props>()

const emits = defineEmits<ToggleGroupRootEmits>()

const forwarded = useForwardProps(restProps)

function updateModelValue(value: ToggleGroupRootEmits['update:modelValue'][0]) {
  if (!allowEmpty && restProps.type === 'single' && value == null) return
  emits('update:modelValue', value)
}

provide(
  toggleGroupVariantKey,
  toRef(() => variant),
)
</script>

<template>
  <ToggleGroupRoot
    data-slot="toggle-group"
    v-bind="forwarded"
    :class="cn(toggleGroupVariants({ variant }), className)"
    @update:model-value="updateModelValue"
  >
    <slot />
  </ToggleGroupRoot>
</template>
