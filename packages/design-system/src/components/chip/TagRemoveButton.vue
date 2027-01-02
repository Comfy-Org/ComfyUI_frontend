<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { tagRemoveButtonVariants } from '@comfyorg/design-system/tag.variants'
import { cn } from '@comfyorg/tailwind-utils'
import type { HTMLAttributes } from 'vue'

const { tooltip, class: className } = defineProps<{
  tooltip?: string
  class?: HTMLAttributes['class']
}>()
</script>

<template>
  <Button
    data-slot="tag-remove-button"
    :tooltip
    type="button"
    variant="textonly"
    size="icon-sm"
    :class="cn(tagRemoveButtonVariants(), 'opacity-60', className)"
  >
    <slot>
      <i class="icon-[lucide--x]" aria-hidden="true" />
    </slot>
  </Button>
</template>
