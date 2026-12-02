<template>
  <Teleport to="#main-panel">
    <div
      v-if="treatment === 'scrim'"
      class="pointer-events-none fixed z-1 bg-background/70"
      :style="cover"
      aria-hidden="true"
      data-testid="blank-canvas-agent-scrim"
    />
  </Teleport>
</template>

<script setup lang="ts">
import { useElementBounding } from '@vueuse/core'
import { computed } from 'vue'

import { useShellTreatment } from './shellTreatment'

const { treatment } = useShellTreatment()

const mainPanel = useElementBounding(() =>
  document.getElementById('main-panel')
)

const cover = computed(() => ({
  top: `${mainPanel.top.value}px`,
  left: `${mainPanel.left.value}px`,
  width: `${mainPanel.width.value}px`,
  height: `${mainPanel.height.value}px`
}))
</script>
