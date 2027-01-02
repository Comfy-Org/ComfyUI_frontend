<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import type { HTMLAttributes } from 'vue'

const {
  class: customClass = '',
  disabled = false,
  readonly = false,
} = defineProps<{
  class?: HTMLAttributes['class']
  disabled?: boolean
  readonly?: boolean
}>()

const modelValue = defineModel<boolean>({ default: false })

let toggleRequestedByModifiedEnter = false

function trackModifiedEnter(event: KeyboardEvent) {
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
  toggleRequestedByModifiedEnter = true
  queueMicrotask(() => (toggleRequestedByModifiedEnter = false))
}

function updateModelValue(value: boolean) {
  if (readonly || toggleRequestedByModifiedEnter) return
  modelValue.value = value
}
</script>

<template>
  <SwitchRoot
    data-slot="switch"
    :model-value
    :disabled
    :aria-readonly="readonly || undefined"
    :class="
      cn(
        'group inline-flex h-6 w-10 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-full border-0 bg-transparent p-0 transition-shadow outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-readonly:cursor-default',
        customClass,
      )
    "
    @keydown="trackModifiedEnter"
    @update:model-value="updateModelValue"
  >
    <span
      data-testid="switch-track"
      data-part="switch-track"
      class="pointer-events-none inline-flex h-5 w-9 items-center rounded-full border border-transparent bg-foreground/32 px-0.5 transition-colors group-data-[state=checked]:bg-foreground"
    >
      <SwitchThumb
        data-part="switch-thumb"
        class="pointer-events-none block size-4 rounded-full bg-white shadow-sm transition-[background-color,translate] data-[state=checked]:translate-x-3.5 data-[state=checked]:bg-background data-[state=unchecked]:translate-x-0"
      />
    </span>
  </SwitchRoot>
</template>
