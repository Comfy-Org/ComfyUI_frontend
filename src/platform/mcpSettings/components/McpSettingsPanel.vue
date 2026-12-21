<template>
  <div class="flex flex-col gap-6 pb-6" data-testid="mcp-settings-panel">
    <div class="flex flex-col gap-1">
      <h2 class="m-0 text-2xl font-semibold">
        {{ $t('mcpSettings.title') }}
      </h2>
      <p class="m-0 text-sm text-muted-foreground">
        {{ $t('mcpSettings.description') }}
      </p>
    </div>

    <section
      v-if="view.showLocal"
      class="flex flex-col gap-4"
      data-testid="mcp-local-section"
    >
      <h3 class="m-0 text-base font-semibold">
        {{ $t('mcpSettings.local.heading') }}
      </h3>
      <FieldSwitch
        id="mcp-local-enabled"
        v-model="localEnabled"
        :label="$t('mcpSettings.local.toggle')"
      />
      <LayoutField singleline :label="$t('mcpSettings.local.statusLabel')">
        <div class="flex min-w-0 items-center gap-3">
          <span
            role="status"
            class="flex min-w-0 items-center gap-2 text-sm"
            :data-testid="`mcp-local-status-${status}`"
          >
            <i
              :class="cn(STATUS_ICONS[status], 'size-4 shrink-0')"
              aria-hidden="true"
            />
            <span class="truncate">
              {{ $t(`mcpSettings.local.status.${status}`) }}
            </span>
          </span>
          <Button
            :variant="status === 'connected' ? 'secondary' : 'primary'"
            :disabled="!localEnabled"
            data-testid="mcp-local-setup"
            @click="openSetupSteps"
          >
            {{
              $t(
                status === 'connected'
                  ? 'mcpSettings.local.addAnother'
                  : 'mcpSettings.local.setUp',
              )
            }}
          </Button>
        </div>
      </LayoutField>
    </section>

    <CloudMcpSection :show-heading="view.showLocal" />
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import FieldSwitch from '@comfyorg/design-system/field/FieldSwitch'
import LayoutField from '@comfyorg/design-system/field/LayoutField'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'

import {
  LOCAL_MCP_TAB_ID,
  useLocalMcpSidebarTab,
} from '@/platform/localMcp/useLocalMcpSidebarTab'
import { useLocalMcpStore } from '@/platform/localMcp/useLocalMcpStore'
import CloudMcpSection from '@/platform/mcpSettings/components/CloudMcpSection.vue'
import { getMcpSettingsView } from '@/platform/mcpSettings/mcpSettingsPreview'
import type { McpLocalStatus } from '@/platform/mcpSettings/mcpSettingsPreview'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

type LocalStatusView = McpLocalStatus | 'off'

const STATUS_ICONS: Record<LocalStatusView, string> = {
  connected: 'icon-[lucide--circle-check] text-success',
  notSetUp: 'icon-[lucide--circle-dashed] text-muted-foreground',
  unreachable: 'icon-[lucide--circle-alert] text-warning',
  off: 'icon-[lucide--circle-off] text-muted-foreground',
}

const view = getMcpSettingsView()
const localMcpStore = useLocalMcpStore()
// Prototype: no backend switch yet, so the choice only lives in this browser.
const localEnabled = useSafeLocalStorage('Comfy.Mcp.LocalEnabled', true)

const status = computed<LocalStatusView>(() => {
  if (!localEnabled.value) return 'off'
  if (view.previewStatus) return view.previewStatus
  return localMcpStore.connected ? 'connected' : 'notSetUp'
})

/** Reuses the "Connect your AI agent" sidebar steps instead of copying them here. */
function openSetupSteps() {
  const sidebarTabStore = useSidebarTabStore()
  const registered = sidebarTabStore.sidebarTabs.some(
    (tab) => tab.id === LOCAL_MCP_TAB_ID,
  )
  if (!registered) sidebarTabStore.registerSidebarTab(useLocalMcpSidebarTab())
  useSettingsDialog().hide()
  if (sidebarTabStore.activeSidebarTabId !== LOCAL_MCP_TAB_ID)
    sidebarTabStore.toggleSidebarTab(LOCAL_MCP_TAB_ID)
}
</script>
