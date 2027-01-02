<template>
  <div
    data-slot="tab-list"
    role="tablist"
    :class="cn('flex w-full items-center gap-2', customClass)"
  >
    <slot />
  </div>
</template>

<script setup lang="ts" generic="T extends string = string">
import { cn } from '@comfyorg/tailwind-utils'
import { provide } from 'vue'

import { TAB_LIST_INJECTION_KEY } from './tabKeys'

const { class: customClass = '' } = defineProps<{ class?: string }>()

const modelValue = defineModel<T>({ required: true })

function select(value: string) {
  modelValue.value = value as T
}

provide(TAB_LIST_INJECTION_KEY, {
  modelValue,
  select,
})
</script>
