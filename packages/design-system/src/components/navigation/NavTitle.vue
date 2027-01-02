<template>
  <h3 class="m-0 text-xs font-bold text-muted-foreground uppercase">
    <button
      v-if="collapsible"
      type="button"
      class="flex w-full cursor-pointer items-center justify-between rounded-sm px-3 pt-5 text-left uppercase select-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
      :aria-expanded="!isCollapsed"
      @click="toggleCollapse"
    >
      {{ title }}
      <i
        :class="
          cn(
            'size-3 text-muted-foreground transition-transform duration-200',
            isCollapsed
              ? 'icon-[lucide--chevron-right]'
              : 'icon-[lucide--chevron-down]',
          )
        "
        aria-hidden="true"
      />
    </button>
    <span v-else class="block px-3 pt-5">{{ title }}</span>
  </h3>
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
