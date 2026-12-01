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

/**
 * DES-1383 PROTOTYPE ONLY: dims the canvas behind the start screen. The DS has
 * no scrim token (its dialog overlay hard-codes `bg-black/70`), so this fades
 * the canvas toward the `background` token instead.
 */
const { treatment } = useShellTreatment()
</script>
