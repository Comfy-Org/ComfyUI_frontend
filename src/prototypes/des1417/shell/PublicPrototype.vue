<template>
  <PrototypeShell v-if="hasOpened" />
  <main
    v-if="!isWide"
    class="fixed inset-0 z-50 flex flex-col items-center justify-center gap-1 bg-background p-6 text-center text-foreground"
  >
    <h1 class="m-0 text-base font-medium">{{ copy.tooNarrow }}</h1>
    <p class="m-0 text-sm text-balance text-muted-foreground">
      {{ copy.tooNarrowHint }}
    </p>
  </main>
</template>

<script setup lang="ts">
import { breakpointsTailwind, useBreakpoints, whenever } from '@vueuse/core'
import { ref } from 'vue'

import { copy } from './copy'
import PrototypeShell from './PrototypeShell.vue'

const isWide = useBreakpoints(breakpointsTailwind).greaterOrEqual('lg')
const hasOpened = ref(false)
whenever(isWide, () => (hasOpened.value = true), { immediate: true })
</script>
