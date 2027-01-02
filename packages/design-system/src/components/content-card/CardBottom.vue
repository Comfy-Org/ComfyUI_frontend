<template>
  <div data-slot="card-bottom" :class="containerClasses">
    <slot></slot>
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'

const { fullHeight = true } = defineProps<{
  fullHeight?: boolean
}>()

const containerClasses = computed(() =>
  cn('w-full flex-1', fullHeight && 'h-full'),
)
</script>
