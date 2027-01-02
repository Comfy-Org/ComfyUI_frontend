<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import type { DialogDescriptionProps } from 'reka-ui'
import { DialogDescription } from 'reka-ui'
import type { HTMLAttributes } from 'vue'

const { class: customClass = '', ...delegated } = defineProps<
  DialogDescriptionProps & { class?: HTMLAttributes['class'] }
>()
</script>

<template>
  <DialogDescription
    data-slot="dialog-description"
    v-bind="delegated"
    :class="cn('text-sm text-muted-foreground', customClass)"
  >
    <slot />
  </DialogDescription>
</template>
