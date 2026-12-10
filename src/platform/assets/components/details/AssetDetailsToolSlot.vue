<template>
  <div :class="cn(!shown && 'invisible')" :aria-hidden="!shown" :inert="!shown">
    <slot />
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

const { shown } = defineProps<{
  /** A hidden tool still takes its room, so the footer keeps its layout. */
  shown: boolean
}>()
</script>
