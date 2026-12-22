<template>
  <div class="flex flex-col gap-4 pb-6" data-testid="mcp-settings-panel">
    <div class="flex flex-col gap-1">
      <h2 class="m-0 text-2xl font-semibold">
        {{ $t('mcpSettings.title') }}
      </h2>
      <p class="m-0 text-sm text-muted-foreground">
        {{ $t('mcpSettings.description') }}
      </p>
    </div>

    <div class="border-t" role="separator" />

    <section class="flex flex-col gap-4" data-testid="mcp-permissions">
      <h3 class="m-0 text-lg font-semibold">
        {{ $t('mcpSettings.permissionsHeading') }}
      </h3>
      <template v-if="view.showLocal">
        <div class="flex flex-col gap-1">
          <FieldSwitch
            id="mcp-local-enabled"
            v-model="localEnabled"
            :label="$t('mcpSettings.local.toggle')"
          />
          <p class="m-0 text-xs text-muted-foreground">
            {{ $t('mcpSettings.local.toggleHint') }}
          </p>
        </div>
        <LayoutField singleline :label="$t('mcpSettings.local.statusLabel')">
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
        </LayoutField>
        <div class="flex items-center justify-between gap-2">
          <span class="truncate text-sm text-muted-foreground">
            {{ $t('mcpSettings.local.targetsLabel') }}
          </span>
          <Select v-model="targets" :disabled="!localEnabled">
            <SelectTrigger
              size="md"
              class="w-auto min-w-64 gap-3"
              data-testid="mcp-targets-trigger"
            >
              <SelectValue>
                {{ $t(`mcpSettings.local.targets.${targets}`) }}
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="end" class="w-96">
              <SelectItem
                v-for="option in MCP_TARGETS"
                :key="option"
                :value="option"
                :text-value="$t(`mcpSettings.local.targets.${option}`)"
                class="items-start"
                text-class="flex flex-col gap-1 whitespace-normal"
                :data-testid="`mcp-targets-${option}`"
              >
                <span>{{ $t(`mcpSettings.local.targets.${option}`) }}</span>
                <span class="text-xs text-muted-foreground">
                  {{ $t(`mcpSettings.local.targetDescriptions.${option}`) }}
                </span>
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </template>
      <div class="flex flex-col gap-1" data-testid="mcp-ask-partner-nodes">
        <LayoutField
          singleline
          :label="$t('mcpSettings.askBeforePartnerNodes')"
        >
          <span class="text-sm">{{ $t('mcpSettings.askAlwaysOn') }}</span>
        </LayoutField>
        <p class="m-0 text-xs text-muted-foreground">
          {{ $t('mcpSettings.askHint') }}
          <Button
            v-if="canOpenPartnerAccess"
            variant="link"
            size="unset"
            class="text-xs font-normal text-foreground underline underline-offset-2"
            data-testid="mcp-partner-access-link"
            @click="openPartnerAccess"
          >
            {{ $t('mcpSettings.partnerAccessLink') }}
          </Button>
        </p>
      </div>
    </section>

    <div class="my-4 border-t" role="separator" />

    <McpAssistantPicker
      :targets="pickerTargets"
      :address
      :tools="tools ?? undefined"
      :needs-install="needsInstall"
    />
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import FieldSwitch from '@comfyorg/design-system/field/FieldSwitch'
import LayoutField from '@comfyorg/design-system/field/LayoutField'
import Select from '@comfyorg/design-system/select/Select'
import SelectContent from '@comfyorg/design-system/select/SelectContent'
import SelectItem from '@comfyorg/design-system/select/SelectItem'
import SelectTrigger from '@comfyorg/design-system/select/SelectTrigger'
import SelectValue from '@comfyorg/design-system/select/SelectValue'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import { computed, onMounted, ref } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { isCloud, isDesktop } from '@/platform/distribution/types'
import { getLocalMcpAddress } from '@/platform/localMcp/localMcpClients'
import type { LocalMcpTools } from '@/platform/localMcp/localMcpClients'
import { useLocalMcpStore } from '@/platform/localMcp/useLocalMcpStore'
import McpAssistantPicker from '@/platform/mcpSettings/components/McpAssistantPicker.vue'
import { getMcpSettingsView } from '@/platform/mcpSettings/mcpSettingsPreview'
import type { McpLocalStatus } from '@/platform/mcpSettings/mcpSettingsPreview'
import { MCP_TARGETS } from '@/platform/mcpSettings/mcpSetupPlans'
import type { McpTargets } from '@/platform/mcpSettings/mcpSetupPlans'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { useWorkspaceUI } from '@/platform/workspace/composables/useWorkspaceUI'

type LocalStatusView = McpLocalStatus | 'off'

const STATUS_ICONS: Record<LocalStatusView, string> = {
  connected: 'icon-[lucide--circle-check] text-success',
  notSetUp: 'icon-[lucide--circle-dashed] text-muted-foreground',
  unreachable: 'icon-[lucide--circle-alert] text-warning',
  off: 'icon-[lucide--circle-off] text-muted-foreground',
}

const view = getMcpSettingsView()
const localMcpStore = useLocalMcpStore()
const localEnabled = useSafeLocalStorage('Comfy.Mcp.LocalEnabled', true)
const { flags } = useFeatureFlags()
const { workspaceRole } = useWorkspaceUI()
const canOpenPartnerAccess = computed(
  () =>
    !view.showLocal &&
    (view.isPreview === true ||
      (isCloud &&
        flags.partnerNodeGovernanceEnabled &&
        workspaceRole.value === 'owner')),
)

function openPartnerAccess() {
  useTelemetry()?.trackLocalMcpEvent({
    name: TelemetryEvents.MCP_SETTINGS_ACTION_TAKEN,
    properties: { action: 'open_partner_node_access', targets: 'cloud' },
  })
  useSettingsDialog().show('workspace-allowlist')
}
const targets = useSafeLocalStorage<McpTargets>('Comfy.Mcp.Targets', 'both')
const address = getLocalMcpAddress(window.location)
const tools = ref<LocalMcpTools | null>(null)

const pickerTargets = computed<McpTargets>(() =>
  view.showLocal && localEnabled.value ? targets.value : 'cloud',
)
const needsInstall = computed(
  () => !isDesktop && !view.previewStatus && tools.value === null,
)

const status = computed<LocalStatusView>(() => {
  if (!localEnabled.value) return 'off'
  if (view.previewStatus) return view.previewStatus
  return localMcpStore.connected ? 'connected' : 'notSetUp'
})

onMounted(async () => {
  const bridge = window.__comfyDesktop2
  if (!view.showLocal || !bridge?.getLocalMcpTools) return
  tools.value = await bridge.getLocalMcpTools().catch(() => null)
})
</script>
