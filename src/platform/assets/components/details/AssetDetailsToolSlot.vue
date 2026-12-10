<template>
  <div :class="cn(!shown && 'invisible')" :aria-hidden="!shown" :inert="!shown">
    <slot />
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

const { shown } = defineProps<{
  shown: boolean
}>()
</script>
