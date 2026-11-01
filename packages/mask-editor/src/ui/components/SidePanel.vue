<template>
  <div
    class="flex h-full w-56 flex-col divide-y divide-border/50 overflow-y-auto border-l border-border/50 bg-background px-3"
  >
    <SettingsPanelContainer :extension-tools />
    <ImageLayerSettingsPanel :tool-manager="toolManager" />
  </div>
</template>

<script setup lang="ts">
import type { useToolManager } from '#/useToolManager'

import ImageLayerSettingsPanel from './ImageLayerSettingsPanel.vue'
import SettingsPanelContainer from './SettingsPanelContainer.vue'
import type { MaskEditorExtensionTools } from '@/renderer/extensions/maskEditor/composables/useMaskEditorExtensionTools'

const { toolManager, extensionTools } = defineProps<{
  toolManager?: ReturnType<typeof useToolManager>
  extensionTools?: MaskEditorExtensionTools
}>()
</script>
