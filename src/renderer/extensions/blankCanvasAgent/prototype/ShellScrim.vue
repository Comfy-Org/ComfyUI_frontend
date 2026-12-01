<template>
  <div
    v-if="treatment === 'scrim'"
    class="absolute inset-0 bg-background/70"
    aria-hidden="true"
    data-testid="blank-canvas-agent-scrim"
  />
</template>

<script setup lang="ts">
import { useShellTreatment } from './shellTreatment'

const { treatment } = useShellTreatment()
</script>
