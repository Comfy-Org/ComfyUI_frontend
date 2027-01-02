<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import type { ToggleGroupItemProps } from 'reka-ui'
import { ToggleGroupItem, useForwardProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { computed, inject, ref } from 'vue'

import type { ToggleGroupItemVariants } from './toggleGroup.variants'
import {
  toggleGroupItemVariants,
  toggleGroupVariantKey,
} from './toggleGroup.variants'

interface Props extends ToggleGroupItemProps {
  class?: HTMLAttributes['class']
  variant?: ToggleGroupItemVariants['variant']
  size?: ToggleGroupItemVariants['size']
}

const {
  class: className,
  variant,
  size = 'default',
  ...restProps
} = defineProps<Props>()

const contextVariant = inject(toggleGroupVariantKey, ref('default'))

const forwardedProps = useForwardProps(restProps)

const resolvedVariant = computed(
  () => variant ?? contextVariant.value ?? 'default',
)
</script>

<template>
  <ToggleGroupItem
    data-slot="toggle-group-item"
    v-bind="forwardedProps"
    :class="
      cn(
        toggleGroupItemVariants({ variant: resolvedVariant, size }),
        'min-w-0 flex-none',
        className,
      )
    "
  >
    <slot />
  </ToggleGroupItem>
</template>
