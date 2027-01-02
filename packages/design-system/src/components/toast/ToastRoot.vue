<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import type { ToastRootEmits, ToastRootProps } from 'reka-ui'
import { ToastRoot, useForwardPropsEmits } from 'reka-ui'
import type { HTMLAttributes } from 'vue'

const { class: className, ...restProps } = defineProps<
  ToastRootProps & { class?: HTMLAttributes['class'] }
>()
const emits = defineEmits<ToastRootEmits>()
const forwarded = useForwardPropsEmits(restProps, emits)
</script>

<template>
  <ToastRoot
    data-slot="toast-root"
    v-bind="forwarded"
    aria-live="off"
    :class="
      cn(
        'pointer-events-auto relative grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 rounded-lg border bg-background p-4 shadow-lg',
        className,
      )
    "
  >
    <div class="contents" data-reka-toast-announce-exclude="">
      <slot />
    </div>
  </ToastRoot>
</template>
