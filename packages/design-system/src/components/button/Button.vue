<script setup lang="ts">
import type { ButtonVariants } from '@comfyorg/design-system/button.variants'
import { buttonVariants } from '@comfyorg/design-system/button.variants'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip.vue'
import { cn } from '@comfyorg/tailwind-utils'
import type { PrimitiveProps, TooltipContentProps } from 'reka-ui'
import { Primitive } from 'reka-ui'
import type { FunctionalComponent, HTMLAttributes } from 'vue'

defineOptions({ inheritAttrs: false })

interface Props extends PrimitiveProps {
  class?: HTMLAttributes['class']
  disabled?: boolean
  icon?: string
  indicator?: boolean
  loading?: boolean
  size?: ButtonVariants['size']
  tooltip?: string
  tooltipSide?: TooltipContentProps['side']
  variant?: ButtonVariants['variant']
}

const {
  as = 'button',
  class: customClass = '',
  loading = false,
  disabled = false,
} = defineProps<Props>()

const WithoutTooltip: FunctionalComponent = (_, { slots }) =>
  slots.default?.()[0]
</script>

<template>
  <component
    :is="tooltip === undefined ? WithoutTooltip : TextTooltip"
    :text="tooltip"
    :side="tooltipSide"
  >
    <template v-if="$slots.tooltip" #content>
      <slot name="tooltip" />
    </template>
    <Primitive
      data-slot="button"
      :as
      :as-child
      :disabled="disabled || loading"
      :aria-busy="loading || undefined"
      :data-variant="variant"
      :class="cn(buttonVariants({ variant, size }), customClass)"
      v-bind="$attrs"
    >
      <i
        v-if="loading"
        class="icon-[lucide--loader-circle] animate-spin"
        aria-hidden="true"
      />
      <template v-if="loading">
        <span class="sr-only"><slot /></span>
      </template>
      <template v-else>
        <i v-if="icon" :class="icon" aria-hidden="true" />
        <slot />
      </template>
      <span
        v-if="indicator"
        aria-hidden="true"
        class="pointer-events-none absolute -top-1 -right-1 size-2 rounded-full bg-foreground"
      />
    </Primitive>
  </component>
</template>
