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

    <div class="border-t" role="separator" />

    <div
      v-if="view.showLocal"
      class="flex flex-col gap-4"
      data-testid="mcp-local-settings"
    >
      <FieldSwitch
        id="mcp-local-enabled"
        v-model="localEnabled"
        :label="$t('mcpSettings.local.toggle')"
      />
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
        <span
          class="flex min-w-0 items-center gap-1 text-sm text-muted-foreground"
        >
          <span class="truncate">{{
            $t('mcpSettings.local.targetsLabel')
          }}</span>
          <Button
            variant="muted-textonly"
            size="icon-sm"
            :tooltip="$t('mcpSettings.local.targetsHint')"
            :aria-label="$t('mcpSettings.local.targetsInfo')"
            data-testid="mcp-targets-info"
          >
            <i class="icon-[lucide--info] size-3.5" aria-hidden="true" />
          </Button>
        </span>
        <Select v-model="targets" :disabled="!localEnabled">
          <SelectTrigger
            size="md"
            class="w-auto min-w-64 gap-3"
            data-testid="mcp-targets-trigger"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem
              v-for="option in MCP_TARGETS"
              :key="option"
              :value="option"
              :data-testid="`mcp-targets-${option}`"
            >
              {{ $t(`mcpSettings.local.targets.${option}`) }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <FieldSwitch
        id="mcp-ask-partner-nodes"
        v-model="askBeforePartnerNodes"
        :label="$t('mcpSettings.askBeforePartnerNodes')"
        data-testid="mcp-ask-partner-nodes"
      />
    </div>

    <McpAssistantPicker
      :targets="pickerTargets"
      :address
      :tools="tools ?? undefined"
      :needs-install="needsInstall"
    >
      <template v-if="!view.showLocal" #before-assistants>
        <FieldSwitch
          id="mcp-ask-partner-nodes"
          v-model="askBeforePartnerNodes"
          :label="$t('mcpSettings.askBeforePartnerNodes')"
          data-testid="mcp-ask-partner-nodes"
        />
      </template>
    </McpAssistantPicker>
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
import { computed, onMounted, ref } from 'vue'

import { isDesktop } from '@/platform/distribution/types'
import { getLocalMcpAddress } from '@/platform/localMcp/localMcpClients'
import type { LocalMcpTools } from '@/platform/localMcp/localMcpClients'
import { useLocalMcpStore } from '@/platform/localMcp/useLocalMcpStore'
import McpAssistantPicker from '@/platform/mcpSettings/components/McpAssistantPicker.vue'
import { getMcpSettingsView } from '@/platform/mcpSettings/mcpSettingsPreview'
import type { McpLocalStatus } from '@/platform/mcpSettings/mcpSettingsPreview'
import { MCP_TARGETS } from '@/platform/mcpSettings/mcpSetupPlans'
import type { McpTargets } from '@/platform/mcpSettings/mcpSetupPlans'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'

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
const askBeforePartnerNodes = useSafeLocalStorage(
  'Comfy.Mcp.AskBeforePartnerNodes',
  true,
)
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
