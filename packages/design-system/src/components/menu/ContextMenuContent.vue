<script setup lang="ts">
import type { ContextMenuContentEmits, ContextMenuContentProps } from 'reka-ui'
import {
  ContextMenuContent,
  ContextMenuPortal,
  injectContextMenuRootContext,
  useForwardPropsEmits,
} from 'reka-ui'
import { computed, provide } from 'vue'
import type { HTMLAttributes } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

import { menuLevelKey, useSlotElement } from './menuLevel'
import { menuContentClass } from './menuStyles'

defineOptions({ inheritAttrs: false })

const { class: className, ...restProps } = defineProps<
  ContextMenuContentProps & { class?: HTMLAttributes['class'] }
>()
const emits = defineEmits<ContextMenuContentEmits>()
const forwarded = useForwardPropsEmits(restProps, emits)
const rootContext = injectContextMenuRootContext()
const {
  element: contentElement,
  track: trackContent,
  release: releaseContent,
} = useSlotElement()
provide(menuLevelKey, {
  element: contentElement,
  side: computed(() => 'right' as const),
})
</script>

<template>
  <ContextMenuPortal :key="Number(rootContext.open.value)">
    <ContextMenuContent
      v-bind="{ ...forwarded, ...$attrs }"
      as-child
      data-part="menu"
      :class="cn(menuContentClass, className)"
    >
      <div @vue:mounted="trackContent" @vue:unmounted="releaseContent">
        <slot />
      </div>
    </ContextMenuContent>
  </ContextMenuPortal>
</template>
