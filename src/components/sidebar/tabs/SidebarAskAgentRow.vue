<template>
  <div :class="cn('px-2', divided && 'mt-2 border-t pt-2')">
    <button
      type="button"
      :class="cn(treeItemClass, 'px-2')"
      @click="emit('click')"
    >
      <i
        aria-hidden="true"
        class="icon-[lucide--astroid] text-muted-foreground"
      />
      <span class="min-w-0 flex-1 truncate text-left">
        {{ label }}
      </span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { treeItemClass } from '@comfyorg/design-system/lib/tree/treeStyles'
import { cn } from '@comfyorg/tailwind-utils'

const { label, divided = false } = defineProps<{
  label: string
  divided?: boolean
}>()
const emit = defineEmits<{ click: [] }>()
</script>
