<template>
  <RunCapacityPanel v-if="capacity" :capacity="capacity" />
</template>

<script setup lang="ts">
import { defineAsyncComponent } from 'vue'

import { useRunCapacity } from './useRunCapacity'

const RunCapacityPanel = defineAsyncComponent(
  () => import('./RunCapacityPanel.vue'),
)

const capacity = useRunCapacity()
</script>
