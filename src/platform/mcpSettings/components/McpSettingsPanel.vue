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
      <div class="flex flex-col gap-1" data-testid="mcp-paid-partner-models">
        <LayoutField singleline :label="$t('mcpSettings.paidPartnerModels')">
          <span class="text-sm">{{ $t('mcpSettings.needsApproval') }}</span>
        </LayoutField>
        <Button
          v-if="canOpenPartnerAccess"
          variant="link"
          size="unset"
          class="self-start text-xs font-normal text-foreground underline underline-offset-2"
          data-testid="mcp-partner-access-link"
          @click="openPartnerAccess"
        >
          {{ $t('mcpSettings.partnerAccessLink') }}
        </Button>
      </div>
    </section>

    <div class="my-4 border-t" role="separator" />

    <McpAssistantPicker
      :targets="pickerTargets"
      :address
      :tools="tools ?? undefined"
      :needs-install="needsInstall"
    >
      <template v-if="view.showLocal && lastUsedLabel" #status>
        <TextTooltip :text="lastUsedExact">
          <span
            class="text-xs text-muted-foreground"
            :tabindex="lastUsedExact ? 0 : undefined"
            data-testid="mcp-last-used"
          >
            {{ lastUsedLabel }}
          </span>
        </TextTooltip>
      </template>
      <template v-if="view.showLocal" #controls>
        <div class="flex items-center gap-3">
          <span class="text-sm text-muted-foreground">
            {{ $t('mcpSettings.local.targetsLabel') }}
          </span>
          <Select v-model="targets">
            <SelectTrigger
              size="md"
              class="w-auto min-w-64 gap-3"
              data-testid="mcp-targets-trigger"
            >
              <SelectValue>
                {{ $t(`mcpSettings.local.targets.${targets}`) }}
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="start" class="w-96">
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
    </McpAssistantPicker>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import LayoutField from '@comfyorg/design-system/field/LayoutField'
import Select from '@comfyorg/design-system/select/Select'
import SelectContent from '@comfyorg/design-system/select/SelectContent'
import SelectItem from '@comfyorg/design-system/select/SelectItem'
import SelectTrigger from '@comfyorg/design-system/select/SelectTrigger'
import SelectValue from '@comfyorg/design-system/select/SelectValue'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import { useTelemetry } from '@comfyorg/telemetry'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { isCloud, isDesktop } from '@/platform/distribution/types'
import { getLocalMcpAddress } from '@/platform/localMcp/localMcpClients'
import type { LocalMcpTools } from '@/platform/localMcp/localMcpClients'
import { useLocalMcpStore } from '@/platform/localMcp/useLocalMcpStore'
import McpAssistantPicker from '@/platform/mcpSettings/components/McpAssistantPicker.vue'
import { getMcpSettingsView } from '@/platform/mcpSettings/mcpSettingsPreview'
import { MCP_TARGETS } from '@/platform/mcpSettings/mcpSetupPlans'
import type { McpTargets } from '@/platform/mcpSettings/mcpSetupPlans'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { useWorkspaceUI } from '@/platform/workspace/composables/useWorkspaceUI'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const { t, locale } = useI18n()
const view = getMcpSettingsView()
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
  view.showLocal ? targets.value : 'cloud',
)
const needsInstall = computed(
  () => !isDesktop && !view.isPreview && tools.value === null,
)

const localMcpStore = useLocalMcpStore()
const lastUsedAt = computed<number | null | undefined>(() => {
  if (view.previewLastUsedAt !== undefined) return view.previewLastUsedAt
  return localMcpStore.connected ? undefined : null
})

function relativeTime(timestamp: number): string {
  const elapsed = Date.now() - timestamp
  const format = new Intl.RelativeTimeFormat(locale.value, { numeric: 'auto' })
  if (elapsed < HOUR)
    return format.format(-Math.floor(elapsed / MINUTE), 'minute')
  if (elapsed < DAY) return format.format(-Math.floor(elapsed / HOUR), 'hour')
  return format.format(-Math.floor(elapsed / DAY), 'day')
}

const lastUsedLabel = computed(() => {
  const at = lastUsedAt.value
  if (at === undefined) return ''
  if (at === null) return t('mcpSettings.local.notUsedYet')
  return t('mcpSettings.local.lastUsed', { time: relativeTime(at) })
})
const lastUsedExact = computed(() => {
  const at = lastUsedAt.value
  if (at === undefined || at === null) return ''
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(at)
})

onMounted(async () => {
  const bridge = window.__comfyDesktop2
  if (!view.showLocal || !bridge?.getLocalMcpTools) return
  tools.value = await bridge.getLocalMcpTools().catch(() => null)
})
</script>
