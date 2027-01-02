<script setup lang="ts">
import { tagVariants } from '@comfyorg/design-system/tag.variants'
import { cn } from '@comfyorg/tailwind-utils'
import type { TagsInputItemProps } from 'reka-ui'
import { TagsInputItem, useForwardProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'

const { class: className, ...restProps } = defineProps<
  TagsInputItemProps & { class?: HTMLAttributes['class'] }
>()

const forwardedProps = useForwardProps(restProps)
</script>

<template>
  <TagsInputItem
    data-slot="tags-input-item"
    v-bind="forwardedProps"
    :class="cn(tagVariants({ removable: true }), className)"
  >
    <slot />
  </TagsInputItem>
</template>
