<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import type { ToastTitleProps } from 'reka-ui'
import { ToastTitle, useForwardProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'

const { class: className, ...restProps } = defineProps<
  ToastTitleProps & { class?: HTMLAttributes['class'] }
>()
const forwardedProps = useForwardProps(restProps)
</script>

<template>
  <ToastTitle
    data-slot="toast-title"
    v-bind="forwardedProps"
    :class="
      cn('text-sm font-medium wrap-break-word whitespace-pre-line', className)
    "
  >
    <slot />
  </ToastTitle>
</template>
