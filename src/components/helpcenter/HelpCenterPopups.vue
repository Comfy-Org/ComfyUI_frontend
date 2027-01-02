<template>
  <Teleport v-if="isHelpCenterVisible" to="body">
    <div
      ref="portalTarget"
      class="pointer-events-none fixed inset-0 z-overlay *:pointer-events-auto"
    >
      <ConfigProvider
        v-if="portalTarget"
        v-bind="config"
        :teleport-to="portalTarget"
      >
        <div
          class="help-center-backdrop"
          data-testid="help-center-backdrop"
          @click="closeHelpCenter"
        />
        <div
          class="help-center-popup"
          data-testid="help-center-popup"
          :class="{
            'sidebar-left': sidebarLocation === 'left',
            'sidebar-right': sidebarLocation === 'right',
            'small-sidebar': isSmall,
          }"
        >
          <HelpCenterMenuContent @close="closeHelpCenter" />
        </div>
      </ConfigProvider>
    </div>
  </Teleport>

  <!-- Release Notification Toast positioned within canvas area -->
  <Teleport to="#graph-canvas-container">
    <ReleaseNotificationToast
      :is-visible="showUpdatePopups"
      :position="sidebarLocation === 'right' ? 'bottom-right' : 'bottom-left'"
    />
  </Teleport>

  <!-- WhatsNew Popup positioned within canvas area -->
  <Teleport to="#graph-canvas-container">
    <WhatsNewPopup
      :is-visible="showUpdatePopups"
      :class="{
        'sidebar-left': sidebarLocation === 'left',
        'sidebar-right': sidebarLocation === 'right',
        'small-sidebar': isSmall,
      }"
      @whats-new-dismissed="handleWhatsNewDismissed"
    />
  </Teleport>
</template>

<script setup lang="ts">
import { ConfigProvider, injectConfigProviderContext } from 'reka-ui'
import { computed, reactive, useTemplateRef } from 'vue'

import { useHelpCenter } from '@/composables/useHelpCenter'
import ReleaseNotificationToast from '@/platform/updates/components/ReleaseNotificationToast.vue'
import WhatsNewPopup from '@/platform/updates/components/WhatsNewPopup.vue'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import HelpCenterMenuContent from './HelpCenterMenuContent.vue'

const config = reactive(injectConfigProviderContext(null) ?? {})
const portalTarget = useTemplateRef<HTMLDivElement>('portalTarget')
const canvasStore = useCanvasStore()
const agentPanelStore = useAgentPanelStore()
const isAgentFloatingOverCanvas = computed(
  () => agentPanelStore.isVisible && agentPanelStore.isOverlay,
)
const showUpdatePopups = computed(
  () => !canvasStore.isPickingNodes && !isAgentFloatingOverCanvas.value,
)
const { isSmall = false } = defineProps<{
  isSmall?: boolean
}>()

const {
  isHelpCenterVisible,
  sidebarLocation,
  closeHelpCenter,
  handleWhatsNewDismissed,
} = useHelpCenter()
</script>

<style scoped>
.help-center-backdrop {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: transparent;
}

.help-center-popup {
  position: absolute;
  bottom: calc(1rem + env(safe-area-inset-bottom));
  max-width: calc(100vw - var(--sidebar-default-connected-width, 56px) - 2rem);
  animation: slideInUp 0.2s ease-out;
  pointer-events: auto;
}

.help-center-popup.sidebar-left {
  left: calc(var(--sidebar-default-connected-width, 56px) + 1rem);
}

.help-center-popup.sidebar-left.small-sidebar {
  left: calc(var(--sidebar-default-connected-width, 56px) + 1rem);
}

.help-center-popup.sidebar-right {
  right: calc(var(--sidebar-default-connected-width, 56px) + 1rem);
}

@media (max-width: 639px), (max-height: 500px) and (pointer: coarse) {
  .help-center-popup {
    width: min(
      20rem,
      calc(100vw - var(--sidebar-default-connected-width, 56px) - 2rem)
    );
  }
}

@keyframes slideInUp {
  from {
    opacity: 0;
    transform: translateY(20px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
