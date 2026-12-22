<template>
  <section class="flex flex-col gap-4" data-testid="mcp-assistant-picker">
    <h3 id="mcp-assistant-label" class="m-0 text-lg font-semibold">
      {{ $t('mcpSettings.cloud.chooseAssistant') }}
    </h3>

    <div class="@container">
      <ToggleGroup
        v-model="selectedId"
        type="single"
        variant="outline"
        :allow-empty="false"
        aria-labelledby="mcp-assistant-label"
        class="grid grid-cols-2 gap-2 @lg:grid-cols-3 @3xl:grid-cols-5"
      >
        <ToggleGroupItem
          v-for="assistant in MCP_ASSISTANTS"
          :key="assistant.id"
          :value="assistant.id"
          size="lg"
          class="h-12 w-full justify-start gap-3 rounded-lg border-solid px-4 data-[state=on]:border-foreground/40"
          :data-testid="`mcp-assistant-${assistant.id}`"
        >
          <i
            :class="cn(assistant.icon, 'size-5 shrink-0')"
            aria-hidden="true"
          />
          <span class="truncate">
            {{ $t(`mcpSettings.assistants.${assistant.id}.name`) }}
          </span>
        </ToggleGroupItem>
      </ToggleGroup>
    </div>

    <Card
      surface="secondary"
      class="flex flex-col gap-4 p-4"
      data-testid="mcp-assistant-detail"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="flex min-w-0 flex-col gap-1">
          <h4 class="m-0 text-sm font-semibold">
            {{
              $t('mcpSettings.cloud.addTo', {
                assistant: $t(`mcpSettings.assistants.${selectedId}.askName`),
              })
            }}
          </h4>
          <p v-if="plan.noteKey" class="m-0 text-sm text-muted-foreground">
            {{ $t(plan.noteKey) }}
          </p>
          <p
            v-if="targets !== 'cloud' && !needsInstall && plan.blocks.length"
            class="m-0 text-sm text-muted-foreground"
          >
            {{ $t('mcpSettings.local.steps.desktopInstalled') }}
          </p>
        </div>
        <Button
          v-if="plan.action?.kind === 'link'"
          as="a"
          variant="primary"
          class="-my-1.5 shrink-0"
          :href="plan.action.href"
          target="_blank"
          rel="noopener noreferrer"
          data-testid="mcp-assistant-action"
          @click="track(plan.action.event)"
        >
          {{ $t(plan.action.labelKey) }}
          <i class="icon-[lucide--external-link]" aria-hidden="true" />
        </Button>
        <Button
          v-else-if="plan.action?.kind === 'copy'"
          variant="primary"
          class="-my-1.5 shrink-0"
          data-testid="mcp-assistant-action"
          @click="copy(plan.action.text, plan.action.event)"
        >
          <i class="icon-[lucide--copy]" aria-hidden="true" />
          {{ $t(plan.action.labelKey) }}
        </Button>
      </div>

      <div
        v-if="needsInstall && targets !== 'cloud'"
        class="flex flex-col gap-2"
      >
        <p class="m-0 text-sm text-muted-foreground">
          {{ $t('mcpSettings.local.steps.installFirst') }}
        </p>
        <pre
          class="m-0 overflow-x-auto rounded-md bg-background p-3 font-mono text-xs"
          >{{ LOCAL_MCP_INSTALL_COMMAND }}</pre>
      </div>

      <div
        v-for="block in plan.blocks"
        :key="block.code"
        class="flex flex-col gap-2"
        data-testid="mcp-setup-code"
      >
        <div
          v-if="block.labelKey"
          class="flex items-center justify-between gap-3"
        >
          <span class="text-sm text-muted-foreground">
            {{ $t(block.labelKey) }}
          </span>
          <Button
            variant="muted-textonly"
            size="sm"
            @click="copy(block.code, 'copy_commands')"
          >
            <i class="icon-[lucide--copy]" aria-hidden="true" />
            {{ $t('mcpSettings.cloud.copy') }}
          </Button>
        </div>
        <pre
          class="m-0 max-h-48 overflow-auto rounded-md bg-background p-3 font-mono text-xs"
          >{{ block.code }}</pre>
      </div>

      <ol
        v-if="plan.steps.length"
        class="m-0 flex list-decimal flex-col gap-1 pl-5 text-sm text-muted-foreground"
      >
        <li v-for="step in plan.steps" :key="step">
          {{ $t(step) }}
        </li>
        <li data-testid="mcp-test-step">
          {{
            $t('mcpSettings.testStep', {
              assistant: $t(`mcpSettings.assistants.${selectedId}.askName`),
              prompt: $t(`mcpSettings.testPrompts.${testPromptTarget}`),
            })
          }}
        </li>
      </ol>

      <Button
        v-if="plan.link"
        as="a"
        variant="secondary"
        class="self-start"
        :href="plan.link.href"
        target="_blank"
        rel="noopener noreferrer"
        data-testid="mcp-assistant-link"
        @click="track(plan.link.event)"
      >
        {{ $t(plan.link.labelKey) }}
        <i class="icon-[lucide--external-link]" aria-hidden="true" />
      </Button>

      <div v-if="plan.address" class="flex flex-col gap-2">
        <p
          v-if="plan.address.labelKey"
          class="m-0 text-xs text-muted-foreground"
        >
          {{ $t(plan.address.labelKey) }}
        </p>
        <div
          class="flex min-w-0 items-center gap-2 rounded-md border border-border/60 py-1 pr-1 pl-3"
          data-testid="mcp-cloud-address"
        >
          <code
            class="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
          >
            {{ CLOUD_MCP_URL }}
          </code>
          <Button
            variant="muted-textonly"
            size="icon-sm"
            :tooltip="$t('mcpSettings.cloud.copyAddress')"
            :aria-label="$t('mcpSettings.cloud.copyAddress')"
            data-testid="mcp-copy-address"
            @click="copy(CLOUD_MCP_URL, 'copy_address')"
          >
            <i class="icon-[lucide--copy] size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </Card>
  </section>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Card from '@comfyorg/design-system/card/Card'
import ToggleGroup from '@comfyorg/design-system/toggle-group/ToggleGroup'
import ToggleGroupItem from '@comfyorg/design-system/toggle-group/ToggleGroupItem'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import type {
  McpSettingsAction,
  McpSettingsAssistant,
} from '@comfyorg/telemetry/types'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import { computed, ref } from 'vue'

import { useCopyToClipboard } from '@/composables/useCopyToClipboard'
import { LOCAL_MCP_INSTALL_COMMAND } from '@/platform/localMcp/localMcpClients'
import type { LocalMcpTools } from '@/platform/localMcp/localMcpClients'
import {
  CLOUD_MCP_URL,
  MCP_ASSISTANTS,
} from '@/platform/mcpSettings/mcpAssistants'
import type { McpAssistantId } from '@/platform/mcpSettings/mcpAssistants'
import { getMcpSetupPlan } from '@/platform/mcpSettings/mcpSetupPlans'
import type { McpTargets } from '@/platform/mcpSettings/mcpSetupPlans'

const {
  targets,
  address,
  tools,
  needsInstall = false,
} = defineProps<{
  targets: McpTargets
  address?: string
  tools?: LocalMcpTools
  needsInstall?: boolean
}>()

const selectedId = ref<McpAssistantId>('claude')
const plan = computed(() =>
  getMcpSetupPlan(selectedId.value, targets, { address, tools }),
)

const testPromptTarget = computed<McpTargets>(() =>
  selectedId.value === 'chatgpt' ? 'cloud' : targets,
)

const TELEMETRY_ASSISTANT: Record<McpAssistantId, McpSettingsAssistant> = {
  claude: 'claude',
  chatgpt: 'chatgpt',
  cursor: 'cursor',
  claudeCode: 'claude_code',
  other: 'other',
}

const { copyToClipboard } = useCopyToClipboard()

async function copy(text: string, action: McpSettingsAction) {
  track(action)
  await copyToClipboard(text)
}

function track(action: McpSettingsAction) {
  useTelemetry()?.trackLocalMcpEvent({
    name: TelemetryEvents.MCP_SETTINGS_ACTION_TAKEN,
    properties: {
      assistant: TELEMETRY_ASSISTANT[selectedId.value],
      action,
      targets,
    },
  })
}
</script>
