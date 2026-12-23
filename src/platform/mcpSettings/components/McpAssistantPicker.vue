<template>
  <section class="flex flex-col gap-4" data-testid="mcp-assistant-picker">
    <h3 id="mcp-assistant-label" class="m-0 text-lg font-semibold">
      {{ $t('mcpSettings.cloud.chooseAssistant') }}
    </h3>

    <slot name="controls" />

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
      <div class="flex items-baseline justify-between gap-3">
        <div class="flex min-w-0 flex-col gap-1">
          <h4 class="m-0 text-sm font-semibold" data-testid="mcp-card-title">
            {{
              $t(
                usedAt === undefined
                  ? 'mcpSettings.cloud.addTo'
                  : 'mcpSettings.cloud.comfyIn',
                {
                  assistant: $t(`mcpSettings.assistants.${selectedId}.askName`),
                },
              )
            }}
          </h4>
          <p v-if="plan.noteKey" class="m-0 text-sm text-muted-foreground">
            {{ $t(plan.noteKey) }}
          </p>
        </div>
        <TextTooltip v-if="usedAt !== undefined" :text="formatExact(usedAt)">
          <span
            class="shrink-0 text-xs text-muted-foreground"
            tabindex="0"
            data-testid="mcp-last-used"
          >
            {{
              $t('mcpSettings.local.lastUsed', {
                time: formatRelative(usedAt),
              })
            }}
          </span>
        </TextTooltip>
      </div>

      <CollapsibleRoot
        v-model:open="stepsOpen"
        class="flex flex-col gap-4"
        :disabled="usedAt === undefined"
      >
        <CollapsibleTrigger v-if="usedAt !== undefined" as-child>
          <Button
            variant="textonly"
            class="group -ml-2 self-start"
            data-testid="mcp-steps-toggle"
          >
            {{ $t('mcpSettings.cloud.setupSteps') }}
            <i
              class="icon-[lucide--chevron-down] transition-transform group-data-[state=open]:rotate-180"
              aria-hidden="true"
            />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent
          class="flex flex-col gap-4"
          data-testid="mcp-setup-steps"
        >
          <p
            v-if="targets !== 'cloud' && !needsInstall && plan.blocks.length"
            :class="cn('m-0 text-sm text-muted-foreground', !usedAt && '-mt-3')"
          >
            {{ $t('mcpSettings.local.steps.desktopInstalled') }}
          </p>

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
            v-for="(block, index) in plan.blocks"
            :key="block.code"
            class="flex flex-col gap-2"
            data-testid="mcp-setup-code"
          >
            <span v-if="block.labelKey" class="text-sm text-muted-foreground">
              {{ $t(block.labelKey) }}
            </span>
            <div
              class="flex min-w-0 items-start gap-2 rounded-md bg-background p-1 pl-3"
            >
              <pre
                class="m-0 max-h-48 min-w-0 flex-1 overflow-auto py-2 font-mono text-xs/4"
                >{{ block.code }}</pre>
              <Button
                :variant="index === 0 ? 'inverted' : 'textonly'"
                class="shrink-0"
                :aria-label="$t(block.copyLabelKey)"
                data-testid="mcp-copy-code"
                @click="copy(block.code, block.event)"
              >
                <i class="icon-[lucide--copy]" aria-hidden="true" />
                {{ $t('mcpSettings.cloud.copy') }}
              </Button>
            </div>
          </div>

          <div v-if="plan.address" class="flex flex-col gap-2">
            <p
              v-if="plan.address.labelKey"
              class="m-0 text-xs text-muted-foreground"
            >
              {{ $t(plan.address.labelKey) }}
            </p>
            <div
              class="flex min-w-0 items-center gap-2 rounded-md border border-border/60 p-1 pl-3"
              data-testid="mcp-cloud-address"
            >
              <code
                class="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
              >
                {{ CLOUD_MCP_URL }}
              </code>
              <Button
                :variant="plan.blocks.length ? 'textonly' : 'inverted'"
                class="shrink-0"
                :aria-label="$t('mcpSettings.cloud.copyAddress')"
                data-testid="mcp-copy-address"
                @click="copy(CLOUD_MCP_URL, 'copy_address')"
              >
                <i class="icon-[lucide--copy]" aria-hidden="true" />
                {{ $t('mcpSettings.cloud.copy') }}
              </Button>
            </div>
          </div>

          <ol
            v-if="plan.steps.length"
            class="m-0 flex list-decimal flex-col gap-1 pl-5 text-sm text-muted-foreground"
          >
            <li v-for="step in plan.steps" :key="stepKey(step)">
              <template v-if="typeof step === 'string'">{{
                $t(step)
              }}</template>
              <i18n-t v-else :keypath="step.key" tag="span">
                <template #link>
                  <a
                    :href="step.link.href"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-foreground underline underline-offset-2"
                    data-testid="mcp-step-link"
                    @click="track(step.link.event)"
                    >{{ $t(step.link.labelKey) }}</a
                  >
                </template>
              </i18n-t>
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
        </CollapsibleContent>
      </CollapsibleRoot>

      <CollapsibleRoot
        v-if="plan.disconnect"
        v-model:open="disconnectOpen"
        class="flex flex-col gap-4 border-t border-border/60 pt-3"
        data-testid="mcp-disconnect"
      >
        <CollapsibleTrigger as-child>
          <Button
            variant="textonly"
            class="group -ml-2 self-start"
            data-testid="mcp-disconnect-toggle"
          >
            {{ $t('mcpSettings.disconnect.heading') }}
            <i
              class="icon-[lucide--chevron-down] transition-transform group-data-[state=open]:rotate-180"
              aria-hidden="true"
            />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent
          class="flex flex-col gap-4"
          data-testid="mcp-disconnect-content"
        >
          <div v-if="plan.disconnect.lines.length" class="flex flex-col gap-1">
            <i18n-t
              v-for="item in plan.disconnect.lines"
              :key="item.key"
              :keypath="item.key"
              tag="p"
              class="m-0 text-sm text-muted-foreground"
              data-testid="mcp-disconnect-line"
            >
              <template v-for="(value, name) in item.code" :key="name" #[name]>
                <code class="font-mono text-xs">{{ value }}</code>
              </template>
            </i18n-t>
          </div>
          <div
            v-for="block in plan.disconnect.blocks"
            :key="block.code"
            class="flex flex-col gap-2"
            data-testid="mcp-disconnect-code"
          >
            <span v-if="block.labelKey" class="text-sm text-muted-foreground">
              {{ $t(block.labelKey) }}
            </span>
            <div
              class="flex min-w-0 items-start gap-2 rounded-md bg-background p-1 pl-3"
            >
              <pre
                class="m-0 max-h-48 min-w-0 flex-1 overflow-auto py-2 font-mono text-xs/4"
                >{{ block.code }}</pre>
              <Button
                variant="textonly"
                class="shrink-0"
                :aria-label="$t(block.copyLabelKey)"
                @click="copy(block.code, block.event)"
              >
                <i class="icon-[lucide--copy]" aria-hidden="true" />
                {{ $t('mcpSettings.cloud.copy') }}
              </Button>
            </div>
          </div>
        </CollapsibleContent>
      </CollapsibleRoot>
    </Card>
  </section>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Card from '@comfyorg/design-system/card/Card'
import ToggleGroup from '@comfyorg/design-system/toggle-group/ToggleGroup'
import ToggleGroupItem from '@comfyorg/design-system/toggle-group/ToggleGroupItem'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import type {
  McpSettingsAction,
  McpSettingsAssistant,
} from '@comfyorg/telemetry/types'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from 'reka-ui'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useCopyToClipboard } from '@/composables/useCopyToClipboard'
import { LOCAL_MCP_INSTALL_COMMAND } from '@/platform/localMcp/localMcpClients'
import type { LocalMcpTools } from '@/platform/localMcp/localMcpClients'
import {
  CLOUD_MCP_URL,
  MCP_ASSISTANTS,
} from '@/platform/mcpSettings/mcpAssistants'
import type { McpAssistantId } from '@/platform/mcpSettings/mcpAssistants'
import { getMcpSetupPlan } from '@/platform/mcpSettings/mcpSetupPlans'
import type { McpStep, McpTargets } from '@/platform/mcpSettings/mcpSetupPlans'

const {
  targets,
  address,
  tools,
  needsInstall = false,
  lastUsed = {},
} = defineProps<{
  targets: McpTargets
  address?: string
  tools?: LocalMcpTools
  needsInstall?: boolean
  /** When each assistant last ran something on this computer. Leave out when unknown. */
  lastUsed?: Partial<Record<McpAssistantId, number>>
}>()

const selectedId = ref<McpAssistantId>('claude')

const usedAt = computed(() =>
  targets === 'cloud' || selectedId.value === 'chatgpt'
    ? undefined
    : lastUsed[selectedId.value],
)
const stepsOpen = ref(false)
const disconnectOpen = ref(false)
watch([selectedId, () => targets], () => {
  disconnectOpen.value = false
})
watch(
  [selectedId, usedAt],
  () => {
    stepsOpen.value = usedAt.value === undefined
  },
  { immediate: true },
)

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const { locale } = useI18n()

function formatRelative(timestamp: number): string {
  const elapsed = Date.now() - timestamp
  const format = new Intl.RelativeTimeFormat(locale.value, { numeric: 'auto' })
  if (elapsed < HOUR)
    return format.format(-Math.floor(elapsed / MINUTE), 'minute')
  if (elapsed < DAY) return format.format(-Math.floor(elapsed / HOUR), 'hour')
  return format.format(-Math.floor(elapsed / DAY), 'day')
}

function formatExact(timestamp: number): string {
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp)
}
const plan = computed(() =>
  getMcpSetupPlan(selectedId.value, targets, { address, tools }),
)

function stepKey(step: McpStep): string {
  return typeof step === 'string' ? step : step.key
}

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
