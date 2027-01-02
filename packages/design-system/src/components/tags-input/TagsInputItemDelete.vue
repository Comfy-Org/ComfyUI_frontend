<script setup lang="ts">
import TagRemoveButton from '@comfyorg/design-system/chip/TagRemoveButton'
import type { TagsInputItemDeleteProps } from 'reka-ui'
import { TagsInputItemDelete, useForwardProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'

const { class: className, ...restProps } = defineProps<
  TagsInputItemDeleteProps & {
    class?: HTMLAttributes['class']
  }
>()

const forwardedProps = useForwardProps(restProps)
</script>

<template>
  <TagsInputItemDelete
    data-slot="tags-input-item-delete"
    v-bind="forwardedProps"
    :as="TagRemoveButton"
    :aria-labelledby="undefined"
    :class="className"
  >
    <slot>
      <i class="icon-[lucide--x]" />
    </slot>
  </TagsInputItemDelete>
</template>
