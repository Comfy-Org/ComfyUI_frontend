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
      class="flex flex-col gap-6 p-4"
      data-testid="mcp-assistant-detail"
    >
      <div class="flex flex-col gap-3">
        <div class="flex items-start gap-3">
          <span
            class="grid size-12 shrink-0 place-items-center rounded-lg bg-background"
            aria-hidden="true"
          >
            <i :class="cn(selected.icon, 'size-5')" />
          </span>
          <div class="flex min-w-0 flex-1 flex-col">
            <h4
              class="m-0 text-base font-semibold"
              data-testid="mcp-card-title"
            >
              {{
                $t(
                  usedAt === undefined
                    ? 'mcpSettings.cloud.connectTo'
                    : 'mcpSettings.cloud.comfyIn',
                  {
                    assistant: $t(
                      `mcpSettings.assistants.${selectedId}.askName`,
                    ),
                  },
                )
              }}
            </h4>
            <p
              class="m-0 text-sm text-muted-foreground"
              data-testid="mcp-card-blurb"
            >
              {{ $t(blurbKey) }}
            </p>
          </div>
          <TextTooltip v-if="usedAt !== undefined" :text="formatExact(usedAt)">
            <span
              class="shrink-0 pt-0.5 text-xs text-muted-foreground"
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
        <p v-if="plan.noteKey" class="m-0 text-sm text-muted-foreground">
          {{ $t(plan.noteKey) }}
        </p>
        <p
          v-if="usedAt === undefined && showDesktopInstalled"
          class="m-0 text-sm text-muted-foreground"
        >
          {{ $t('mcpSettings.local.steps.desktopInstalled') }}
        </p>
      </div>

      <McpAddAction
        v-if="plan.action && !actionInList"
        :action="plan.action"
        :assistant="assistantName"
        @open="track('open_add_to_assistant')"
      />

      <CollapsibleRoot
        v-if="steps.length"
        v-model:open="stepsOpen"
        class="flex flex-col gap-3"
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
        <h5
          v-else
          :id="headingId"
          class="m-0 text-sm font-medium text-muted-foreground"
          data-testid="mcp-steps-heading"
        >
          {{
            $t(
              plan.action && !actionInList
                ? 'mcpSettings.cloud.byHand'
                : 'mcpSettings.cloud.steps',
            )
          }}
        </h5>
        <CollapsibleContent
          class="flex flex-col gap-6"
          data-testid="mcp-setup-steps"
        >
          <p
            v-if="usedAt !== undefined && showDesktopInstalled"
            class="m-0 text-sm text-muted-foreground"
            data-testid="mcp-desktop-installed"
          >
            {{ $t('mcpSettings.local.steps.desktopInstalled') }}
          </p>
          <section
            v-for="(group, g) in groups"
            :key="g"
            class="flex flex-col gap-3"
            data-testid="mcp-step-group"
          >
            <h6
              v-if="group.scope"
              :id="`${uid}-group-${g}`"
              class="m-0 text-sm font-semibold text-foreground"
              data-testid="mcp-step-scope"
            >
              {{ $t(`mcpSettings.local.scope.${group.scope}`) }}
            </h6>
            <template v-if="plan.action && group.scope === 'cloud'">
              <McpAddAction
                :action="plan.action"
                :assistant="assistantName"
                @open="track('open_add_to_assistant')"
              />
              <span
                class="pt-3 text-xs font-medium text-muted-foreground"
                data-testid="mcp-by-hand"
              >
                {{ $t('mcpSettings.cloud.byHand') }}
              </span>
            </template>
            <ol
              class="m-0 flex list-none flex-col gap-4 p-0"
              :aria-labelledby="group.scope ? `${uid}-group-${g}` : headingId"
            >
              <li
                v-for="(step, i) in group.steps"
                :key="step.key"
                class="flex gap-3"
                data-testid="mcp-step"
              >
                <span
                  class="grid size-6 shrink-0 place-items-center rounded-full bg-background text-xs text-muted-foreground"
                  aria-hidden="true"
                >
                  {{ group.start + i }}
                </span>
                <div class="flex min-w-0 flex-1 flex-col gap-2">
                  <i18n-t
                    v-if="step.link"
                    :keypath="step.key"
                    tag="span"
                    class="text-sm/6"
                  >
                    <template #link>
                      <a
                        :href="step.link.href"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="underline underline-offset-2"
                        data-testid="mcp-step-link"
                        @click="track(step.link.event)"
                        >{{ $t(step.link.labelKey) }}</a
                      >
                    </template>
                  </i18n-t>
                  <span v-else class="text-sm/6">{{ $t(step.key) }}</span>
                  <McpCopyField
                    v-if="step.code"
                    :value="step.code.code"
                    :label="$t(step.code.copyLabelKey)"
                    data-testid="mcp-setup-code"
                    @copy="copy(step.code.code, step.code.event)"
                  />
                  <McpCopyField
                    v-if="step.address"
                    :value="CLOUD_MCP_URL"
                    :label="$t('mcpSettings.cloud.copyAddress')"
                    data-testid="mcp-cloud-address"
                    @copy="copy(CLOUD_MCP_URL, 'copy_address')"
                  />
                </div>
              </li>
            </ol>
          </section>
          <p class="m-0 text-sm/6 text-foreground" data-testid="mcp-test-step">
            {{
              $t('mcpSettings.testStep', {
                assistant: assistantName,
                prompt: $t(`mcpSettings.testPrompts.${testPromptTarget}`),
              })
            }}
          </p>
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
            <McpCopyField
              :value="block.code"
              :label="$t(block.copyLabelKey)"
              @copy="copy(block.code, block.event)"
            />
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
import { computed, ref, useId, watch } from 'vue'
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
import type {
  McpScope,
  McpStep,
  McpTargets,
} from '@/platform/mcpSettings/mcpSetupPlans'

import McpAddAction from './McpAddAction.vue'
import McpCopyField from './McpCopyField.vue'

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
const { locale, t } = useI18n()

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

const selected = computed(() =>
  MCP_ASSISTANTS.find((a) => a.id === selectedId.value)!,
)

const blurbKey = computed(() =>
  selectedId.value === 'claude' && targets === 'local'
    ? 'mcpSettings.assistants.claude.blurbLocal'
    : `mcpSettings.assistants.${selectedId.value}.blurb`,
)

const usesLocal = computed(
  () => targets !== 'cloud' && selectedId.value !== 'chatgpt',
)

const showDesktopInstalled = computed(() => usesLocal.value && !needsInstall)

const INSTALL_STEP: McpStep = {
  key: 'mcpSettings.step.installLocal',
  code: {
    code: LOCAL_MCP_INSTALL_COMMAND,
    copyLabelKey: 'mcpSettings.local.steps.copyCommand',
    event: 'copy_commands',
  },
}

const steps = computed<readonly McpStep[]>(() => {
  const planSteps = plan.value.steps
  if (!needsInstall || !usesLocal.value) return planSteps
  const scope = planSteps[0]?.scope
  return [{ ...INSTALL_STEP, scope }, ...planSteps]
})

const actionInList = computed(() =>
  steps.value.some((s) => s.scope === 'cloud'),
)

const assistantName = computed(() =>
  t(`mcpSettings.assistants.${selectedId.value}.askName`),
)

interface StepGroup {
  readonly scope?: McpScope
  readonly steps: McpStep[]
  start: number
}

const groups = computed(() => {
  const result: StepGroup[] = []
  for (const step of steps.value) {
    const last = result.at(-1)
    if (last && last.scope === step.scope) last.steps.push(step)
    else result.push({ scope: step.scope, steps: [step], start: 1 })
  }
  const restart =
    result.some((g) => g.scope === 'local') &&
    result.some((g) => g.scope === 'cloud')
  let next = 1
  for (const group of result) {
    group.start = restart ? 1 : next
    next = group.start + group.steps.length
  }
  return result
})

const uid = useId()
const headingId = `${uid}-steps`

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
