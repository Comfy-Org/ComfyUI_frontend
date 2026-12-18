<script setup lang="ts">
import type { DropdownMenuSubTriggerProps } from 'reka-ui'
import { DropdownMenuSubTrigger, useForwardProps } from 'reka-ui'
import { inject, watchEffect } from 'vue'
import type { HTMLAttributes } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

import { menuSubTriggerKey, useSlotElement } from './menuLevel'
import { menuItemClass } from './menuStyles'

const { class: className, ...restProps } = defineProps<
  DropdownMenuSubTriggerProps & { class?: HTMLAttributes['class'] }
>()
const forwarded = useForwardProps(restProps)
const { element: trigger, track, release } = useSlotElement()
const sharedTrigger = inject(menuSubTriggerKey, undefined)
watchEffect(() => {
  if (sharedTrigger) sharedTrigger.value = trigger.value
})
</script>

<template>
  <DropdownMenuSubTrigger
    v-bind="forwarded"
    data-part="menu-item"
    :class="cn(menuItemClass, className)"
    @vue:mounted="track"
    @vue:unmounted="release"
  >
    <slot />
  </DropdownMenuSubTrigger>
</template>
