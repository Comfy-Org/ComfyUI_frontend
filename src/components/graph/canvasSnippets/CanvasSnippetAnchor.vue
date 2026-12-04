<script setup lang="ts">
import { useTemplateRef, watchEffect } from 'vue'

import { useCompositedTransform } from '@/renderer/core/layout/transform/useCompositedTransform'

const { x, y } = defineProps<{ x: number; y: number }>()

const root = useTemplateRef<HTMLElement>('root')
const { setTransform } = useCompositedTransform(root)
watchEffect(() => setTransform(`translate(${x}px, ${y}px)`), { flush: 'post' })
</script>

<template>
  <div ref="root" class="absolute top-0 left-0">
    <slot />
  </div>
</template>
