<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import type { SplitterPanelEmits, SplitterPanelProps } from 'reka-ui'
import { SplitterPanel, useForwardExpose, useForwardPropsEmits } from 'reka-ui'
import type { HTMLAttributes } from 'vue'

const { class: className, ...restProps } = defineProps<
  SplitterPanelProps & { class?: HTMLAttributes['class'] }
>()
const emit = defineEmits<SplitterPanelEmits>()
const forwarded = useForwardPropsEmits(restProps, emit)
const { forwardRef } = useForwardExpose()
</script>

<template>
  <SplitterPanel
    :ref="forwardRef"
    data-slot="splitter-panel"
    v-bind="forwarded"
    :class="cn('min-h-0 min-w-0', className)"
  >
    <slot />
  </SplitterPanel>
</template>
