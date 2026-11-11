<template>
  <div
    class="flex h-full w-56 flex-col divide-y divide-border/50 overflow-y-auto border-l border-border/50 bg-background px-3"
  >
    <SettingsPanelContainer>
      <template v-if="$slots.settings" #default>
        <slot name="settings" />
      </template>
    </SettingsPanelContainer>
    <ImageLayerSettingsPanel :tool-manager="toolManager" />
  </div>
</template>

<script setup lang="ts">
import type { useToolManager } from '#/useToolManager'

import ImageLayerSettingsPanel from './ImageLayerSettingsPanel.vue'
import SettingsPanelContainer from './SettingsPanelContainer.vue'

const { toolManager } = defineProps<{
  toolManager?: ReturnType<typeof useToolManager>
}>()
</script>
