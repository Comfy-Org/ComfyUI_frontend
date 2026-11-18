<template>
  <div class="isolate">
    <div v-if="hasActivePopup" class="fixed inset-0" @click="hideModal"></div>

    <div class="pointer-events-none absolute inset-x-0 bottom-0 flex">
      <div
        role="toolbar"
        :aria-label="t('graphCanvasMenu.canvasToolbar')"
        class="pointer-events-auto ml-auto flex max-w-full min-w-0 gap-1 overflow-x-auto floating-panel"
        @wheel="canvasInteractions.handleWheel"
      >
        <CanvasModeSelector
          :button-styles="stringifiedMinimapStyles.buttonStyles"
        />

        <div class="h-[27px] w-px self-center bg-border" />

        <Button
          :tooltip="fitViewLabel"
          variant="textonly"
          :aria-label="fitViewLabel"
          :style="stringifiedMinimapStyles.buttonStyles"
          class="size-8 p-0"
          @click="() => commandStore.execute('Comfy.Canvas.FitView')"
        >
          <i class="icon-[lucide--focus]" aria-hidden="true" />
        </Button>

        <Button
          :tooltip="t('zoomControls.label')"
          variant="textonly"
          :class="cn('w-15 p-0', isModalVisible && 'not-active:bg-muted')"
          :aria-label="t('zoomControls.label')"
          data-testid="zoom-controls-button"
          :style="stringifiedMinimapStyles.buttonStyles"
          @click="toggleModal"
        >
          <span class="inline-flex items-center gap-1 px-2 text-xs">
            <span>{{ canvasStore.appScalePercentage }}%</span>
            <i class="icon-[lucide--chevron-down]" aria-hidden="true" />
          </span>
        </Button>

        <div class="h-[27px] w-px self-center bg-border" />

        <Button
          :tooltip="minimapLabel"
          variant="textonly"
          :aria-label="minimapLabel"
          data-testid="toggle-minimap-button"
          :style="stringifiedMinimapStyles.buttonStyles"
          :class="
            cn(
              'size-8 p-0',
              settingStore.get('Comfy.Minimap.Visible') && 'not-active:bg-muted'
            )
          "
          @click="onMinimapToggleClick"
        >
          <i class="icon-[lucide--map]" aria-hidden="true" />
        </Button>

        <Button
          :tooltip="linkVisibilityLabel"
          variant="textonly"
          :class="cn('size-8 p-0', linkHidden && 'not-active:bg-muted')"
          :aria-label="linkVisibilityLabel"
          data-testid="toggle-link-visibility-button"
          :style="stringifiedMinimapStyles.buttonStyles"
          @click="onLinkVisibilityToggleClick"
        >
          <i class="icon-[lucide--route-off]" aria-hidden="true" />
        </Button>

        <Button
          v-if="showPinsToggle"
          :tooltip="pinsLabel"
          variant="textonly"
          :class="cn('size-8 p-0', pinsHidden && 'not-active:bg-muted')"
          :aria-label="pinsLabel"
          :aria-pressed="pinsHidden"
          data-testid="toggle-agent-pins-button"
          :style="stringifiedMinimapStyles.buttonStyles"
          @click="commandStore.execute('Comfy.Canvas.ToggleAgentPins')"
        >
          <i class="icon-[lucide--message-square-off]" aria-hidden="true" />
        </Button>
      </div>
    </div>
    <ZoomControlsModal :visible="isModalVisible" @close="hideModal" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { useZoomControls } from '@/composables/useZoomControls'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useTelemetry } from '@comfyorg/telemetry'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import { useMinimap } from '@/renderer/extensions/minimap/composables/useMinimap'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { cn } from '@comfyorg/tailwind-utils'
import { showsPinsControl } from '@/workbench/extensions/agent/proto/des1270'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import CanvasModeSelector from './CanvasModeSelector.vue'
import ZoomControlsModal from './modals/ZoomControlsModal.vue'

const { t } = useI18n()
const commandStore = useCommandStore()
const { formatKeySequence } = useCommandStore()
const canvasStore = useCanvasStore()
const settingStore = useSettingStore()
const canvasInteractions = useCanvasInteractions()
const minimap = useMinimap()

const { isModalVisible, toggleModal, hideModal, hasActivePopup } =
  useZoomControls()

const stringifiedMinimapStyles = computed(() => {
  const buttonKeys = ['borderRadius']
  const additionalButtonStyles = {
    border: 'none'
  }

  const containerStyles = minimap.containerStyles.value

  const buttonStyles = {
    ...Object.fromEntries(
      Object.entries(containerStyles).filter(([key]) =>
        buttonKeys.includes(key)
      )
    ),
    ...additionalButtonStyles
  }
  return { buttonStyles }
})

// Computed properties for reactive states
const linkHidden = computed(
  () => settingStore.get('Comfy.LinkRenderMode') === LiteGraph.HIDDEN_LINK
)

// Computed properties for command text
const fitViewCommandText = computed(() =>
  formatKeySequence(
    commandStore.getCommand('Comfy.Canvas.FitView')
  ).toUpperCase()
)
const minimapCommandText = computed(() =>
  formatKeySequence(
    commandStore.getCommand('Comfy.Canvas.ToggleMinimap')
  ).toUpperCase()
)

// Computed properties for tooltip and aria-label texts
const fitViewLabel = computed(() => {
  const label = t('graphCanvasMenu.fitView')
  const shortcut = fitViewCommandText.value
  return shortcut ? `${label} (${shortcut})` : label
})
const minimapLabel = computed(() => {
  const label = settingStore.get('Comfy.Minimap.Visible')
    ? t('zoomControls.hideMinimap')
    : t('zoomControls.showMinimap')
  const shortcut = minimapCommandText.value
  return shortcut ? `${label} (${shortcut})` : label
})
const linkVisibilityLabel = computed(() =>
  linkHidden.value
    ? t('graphCanvasMenu.showLinks')
    : t('graphCanvasMenu.hideLinks')
)
const agentPanel = useAgentPanelStore()
const pinsHidden = computed(() =>
  settingStore.get('Comfy.Agent.CanvasPinsHidden')
)
const showPinsToggle = computed(
  () => agentPanel.enabled && showsPinsControl('toolbar')
)
const pinsLabel = computed(() =>
  pinsHidden.value ? t('agent.canvas.showPins') : t('agent.canvas.hidePins')
)

onMounted(() => {
  canvasStore.initScaleSync()
})

/**
 * Track minimap toggle button click and execute the command.
 */
const onMinimapToggleClick = () => {
  useTelemetry()?.trackUiButtonClicked({
    button_id: 'graph_menu_minimap_toggle_clicked',
    element_group: 'graph_menu'
  })
  void commandStore.execute('Comfy.Canvas.ToggleMinimap')
}

/**
 * Track hide/show links button click and execute the command.
 */
const onLinkVisibilityToggleClick = () => {
  useTelemetry()?.trackUiButtonClicked({
    button_id: 'graph_menu_hide_links_toggle_clicked',
    element_group: 'graph_menu'
  })
  void commandStore.execute('Comfy.Canvas.ToggleLinkVisibility')
}

onBeforeUnmount(() => {
  canvasStore.cleanupScaleSync()
})
</script>
