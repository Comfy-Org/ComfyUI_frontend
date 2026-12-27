<template>
  <div :class="cn(!shown && 'hidden')" :aria-hidden="!shown" :inert="!shown">
    <slot />
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

const { shown } = defineProps<{
  /** A hidden tool takes no room, so the shown ones sit flush right. */
  shown: boolean
}>()
</script>
