<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import type { ToastDescriptionProps } from 'reka-ui'
import { ToastDescription, useForwardProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'

const { class: className, ...restProps } = defineProps<
  ToastDescriptionProps & { class?: HTMLAttributes['class'] }
>()
const forwardedProps = useForwardProps(restProps)
</script>

<template>
  <ToastDescription
    data-slot="toast-description"
    v-bind="forwardedProps"
    :class="
      cn(
        'mt-1 text-sm wrap-break-word whitespace-pre-line text-muted-foreground',
        className,
      )
    "
  >
    <slot />
  </ToastDescription>
</template>
