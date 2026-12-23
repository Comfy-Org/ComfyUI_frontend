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

    <McpAssistantPicker
      :targets="pickerTargets"
      :address
      :tools="tools ?? undefined"
      :needs-install="needsInstall"
      :last-used="view.showLocal ? view.previewLastUsed : undefined"
    >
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
import Select from '@comfyorg/design-system/select/Select'
import SelectContent from '@comfyorg/design-system/select/SelectContent'
import SelectItem from '@comfyorg/design-system/select/SelectItem'
import SelectTrigger from '@comfyorg/design-system/select/SelectTrigger'
import SelectValue from '@comfyorg/design-system/select/SelectValue'
import { computed, onMounted, ref } from 'vue'

import { isDesktop } from '@/platform/distribution/types'
import { getLocalMcpAddress } from '@/platform/localMcp/localMcpClients'
import type { LocalMcpTools } from '@/platform/localMcp/localMcpClients'
import McpAssistantPicker from '@/platform/mcpSettings/components/McpAssistantPicker.vue'
import { getMcpSettingsView } from '@/platform/mcpSettings/mcpSettingsPreview'
import { MCP_TARGETS } from '@/platform/mcpSettings/mcpSetupPlans'
import type { McpTargets } from '@/platform/mcpSettings/mcpSetupPlans'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'

const view = getMcpSettingsView()
const targets = useSafeLocalStorage<McpTargets>('Comfy.Mcp.Targets', 'both')
const address = getLocalMcpAddress(window.location)
const tools = ref<LocalMcpTools | null>(null)

const pickerTargets = computed<McpTargets>(() =>
  view.showLocal ? targets.value : 'cloud',
)
const needsInstall = computed(
  () => !isDesktop && !view.isPreview && tools.value === null,
)

onMounted(async () => {
  const bridge = window.__comfyDesktop2
  if (!view.showLocal || !bridge?.getLocalMcpTools) return
  tools.value = await bridge.getLocalMcpTools().catch(() => null)
})
</script>
