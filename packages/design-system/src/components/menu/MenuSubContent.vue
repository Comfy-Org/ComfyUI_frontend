<script setup lang="ts">
import type {
  DropdownMenuSubContentEmits,
  DropdownMenuSubContentProps
} from 'reka-ui'
import { DropdownMenuSubContent, useForwardPropsEmits } from 'reka-ui'
import type { HTMLAttributes } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

import { menuContentClass } from './menuStyles'

const {
  class: className,
  width = 'default',
  maxHeight = 'available',
  ...restProps
} = defineProps<
  DropdownMenuSubContentProps & {
    class?: HTMLAttributes['class']
    width?: 'default' | 'compact'
    maxHeight?: 'available' | 'compact'
  }
>()
const emits = defineEmits<DropdownMenuSubContentEmits>()
const forwarded = useForwardPropsEmits(restProps, emits)
</script>

<template>
  <DropdownMenuSubContent
    v-bind="forwarded"
    :class="
      cn(
        menuContentClass,
        width === 'compact' && 'min-w-46.5',
        maxHeight === 'available' &&
          'max-h-(--reka-dropdown-menu-content-available-height)',
        maxHeight === 'compact' && 'max-h-64',
        $slots.footer && 'flex flex-col overflow-hidden p-0',
        className
      )
    "
    @pointermove.stop
  >
    <template v-if="$slots.footer">
      <div
        data-slot="menu-sub-content-body"
        data-testid="menu-sub-content-body"
        class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-1"
      >
        <slot />
      </div>
      <div
        data-slot="menu-sub-content-footer"
        data-testid="menu-sub-content-footer"
        class="shrink-0 px-1 pb-1"
      >
        <slot name="footer" />
      </div>
    </template>
    <slot v-else />
  </DropdownMenuSubContent>
</template>
