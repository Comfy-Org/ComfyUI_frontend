<template>
  <template v-for="(part, index) in highlightQuery(text, query)" :key="index">
    <span
      v-if="part.highlighted"
      data-slot="highlighted-text"
      :class="cn('highlight', highlightClass)"
      >{{ part.text }}</span
    >
    <template v-else>{{ part.text }}</template>
  </template>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

import { highlightQuery } from './highlightQuery'

const { text, query, highlightClass } = defineProps<{
  query: string
  text: string
  highlightClass?: string
}>()
</script>
