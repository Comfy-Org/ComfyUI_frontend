<template>
  <div
    data-slot="nav-title"
    :class="
      cn(
        'm-0 flex items-center justify-between px-3 py-0 pt-5',
        collapsible && 'cursor-pointer select-none',
      )
    "
    @click="collapsible && toggleCollapse()"
  >
    <h3 class="m-0 text-xs font-bold text-muted-foreground uppercase">
      {{ title }}
    </h3>
    <i
      v-if="collapsible"
      :class="
        cn(
          'size-3 text-muted-foreground transition-transform duration-200',
          isCollapsed
            ? 'icon-[lucide--chevron-right]'
            : 'icon-[lucide--chevron-down]',
        )
      "
    />
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'

const {
  title,
  modelValue = false,
  collapsible = false,
} = defineProps<{
  title: string
  modelValue?: boolean
  collapsible?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const isCollapsed = computed({
  get: () => modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

const toggleCollapse = () => {
  isCollapsed.value = !isCollapsed.value
}
</script>
