<script setup lang="ts">
import TagRemoveButton from '@comfyorg/design-system/chip/TagRemoveButton'
import { tagVariants } from '@comfyorg/design-system/tag.variants'
import type { TagVariants } from '@comfyorg/design-system/tag.variants'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip.vue'
import { cn } from '@comfyorg/tailwind-utils'
import type { FunctionalComponent, HTMLAttributes } from 'vue'

defineOptions({ inheritAttrs: false })

const {
  label,
  shape = 'square',
  state = 'default',
  iconOnly = false,
  removable,
  removeLabel,
  removeTooltip,
  interactive = false,
  class: className,
} = defineProps<
  {
    label: string
    shape?: TagVariants['shape']
    state?: TagVariants['state']
    removeTooltip?: string
    interactive?: boolean
    class?: HTMLAttributes['class']
  } & (
    | { removable: true; removeLabel: string; iconOnly?: false }
    | {
        removable?: false
        removeLabel?: string
        /** Shows only the icon slot. The label becomes its accessible name and shows on hover. */
        iconOnly?: boolean
      }
  )
>()

const WithoutTooltip: FunctionalComponent = (_, { slots }) =>
  slots.default?.()[0]

const emit = defineEmits<{
  remove: [event: Event]
}>()

function handleKeydown(event: KeyboardEvent): void {
  if (event.target !== event.currentTarget) return
  if (!interactive) return
  if (event.key === 'Enter' || event.key === ' ') event.preventDefault()
  if (event.key === 'Enter' && event.currentTarget instanceof HTMLElement)
    event.currentTarget.click()
}

function handleKeyup(event: KeyboardEvent): void {
  if (event.target !== event.currentTarget) return
  if (!interactive || event.key !== ' ') return
  event.preventDefault()
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.click()
}
</script>

<template>
  <component :is="iconOnly ? TextTooltip : WithoutTooltip" :text="label">
    <span
      :role="interactive ? 'button' : iconOnly ? 'img' : undefined"
      :aria-label="iconOnly ? label : undefined"
      :tabindex="interactive ? 0 : undefined"
      :class="
        cn(
          tagVariants({ shape, state, removable, iconOnly, interactive }),
          className,
        )
      "
      v-bind="$attrs"
      @keydown="handleKeydown"
      @keyup="handleKeyup"
    >
      <slot name="icon" />
      <span v-if="!iconOnly" class="min-w-0 truncate">{{ label }}</span>
      <slot />
      <TagRemoveButton
        v-if="removable"
        :aria-label="removeLabel"
        :tooltip="removeTooltip"
        @click.stop="emit('remove', $event)"
      />
    </span>
  </component>
</template>
