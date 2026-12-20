<script setup lang="ts">
import {
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRoot,
  DropdownMenuTrigger,
} from 'reka-ui'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import MenuContent from '@comfyorg/design-system/menu/MenuContent'
import MenuSeparator from '@comfyorg/design-system/menu/MenuSeparator'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAgentModelSelectionStore } from '@/workbench/extensions/agent/stores/agent/agentModelSelectionStore'
import type { AgentRunModeValue } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'
import { useAgentRunModeStore } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'

import type { ComposerRadioMenuEntry } from './ComposerMenuRadioSection.vue'
import ComposerMenuRadioSection from './ComposerMenuRadioSection.vue'
import {
  buildModelMenuSections,
  localizeModelLabel,
} from './modelSelectionDisplay'
import RunModePopover from './RunModePopover.vue'

const { t } = useI18n()
const modelStore = useAgentModelSelectionStore()
const runModeStore = useAgentRunModeStore()
const toast = useToast()

const open = ref(false)
const savingMode = ref<AgentRunModeValue | null>(null)
const savingModelId = ref<string | null>(null)
let openCount = 0

function onOpenChange(next: boolean): void {
  if (next && isSwitchingThreadModels.value) return
  open.value = next
  if (next) {
    openCount += 1
    if (modelStore.phase === 'error') void modelStore.retry()
  }
}

function handleSaveModelOutcome(
  outcome: Awaited<ReturnType<typeof modelStore.save>>,
  openedAs: number,
): void {
  switch (outcome.status) {
    case 'saved':
    case 'unavailable':
      if (openedAs === openCount) open.value = false
      return
    case 'superseded':
      return
    case 'disabled':
    case 'not_supported':
      toast.error(t('agent.modelSelectionDisabled'))
      return
    case 'failed':
      reportError(outcome.cause, {
        surface: 'agent',
        errorType: 'agent_model_selection_save_failure',
      })
      toast.error(t('agent.modelSaveFailed'))
      return
  }
}

async function onSelectModel(value: unknown): Promise<void> {
  if (typeof value !== 'string') return
  if (savingModelId.value !== null) return
  if (!modelStore.selections.some((option) => option.id === value)) return

  const openedAs = openCount
  savingModelId.value = value
  try {
    handleSaveModelOutcome(await modelStore.save(value), openedAs)
  } finally {
    savingModelId.value = null
  }
}

async function onSelectMode(value: unknown): Promise<void> {
  if (typeof value !== 'string') return
  const match = runModeOptions.find((option) => option.mode === value)
  if (!match || savingMode.value !== null) return

  const openedAs = openCount
  const previousMode = runModeStore.mode
  savingMode.value = match.mode
  try {
    await runModeStore.save(match.mode, null)
    if (previousMode !== match.mode)
      useTelemetry()?.trackAgentRunModeChanged({
        from: previousMode,
        to: match.mode,
      })
    if (openedAs === openCount) open.value = false
  } catch (error) {
    reportError(error, {
      surface: 'agent',
      errorType: 'agent_run_mode_save_failure',
    })
    toast.error(t('agent.runModeSaveFailed'))
  } finally {
    savingMode.value = null
  }
}

const isSwitchingThreadModels = computed(
  () => !modelStore.hasModels && modelStore.switchingDisplayModel !== null,
)
const showModelTrigger = computed(
  () => modelStore.hasModels || isSwitchingThreadModels.value,
)

watch(isSwitchingThreadModels, (switching) => {
  if (switching) open.value = false
})

const displayModel = computed(
  () => modelStore.selectedModel ?? modelStore.switchingDisplayModel,
)
const selectedModelLabel = computed(() =>
  displayModel.value ? localizeModelLabel(displayModel.value, t) : '',
)
const selectedModelValue = computed(() => modelStore.selectedId ?? '')
const isSavingMode = computed(() => savingMode.value !== null)
const isSavingModel = computed(() => savingModelId.value !== null)
const statusMessage = computed(() =>
  savingMode.value !== null || savingModelId.value !== null
    ? t('g.saving')
    : '',
)

const TRIGGER_LABEL_KEYS: Record<AgentRunModeValue, string> = {
  ask_approval: 'agent.runModeTriggerAsk',
  auto: 'agent.runModeTriggerAuto',
  auto_limited: 'agent.runModeTriggerAutoLimit',
}

const runModeTriggerLabel = computed(() =>
  t(TRIGGER_LABEL_KEYS[runModeStore.mode]),
)

const runModeOptions: {
  mode: AgentRunModeValue
  icon: string
  title: string
  description: string
}[] = [
  {
    mode: 'ask_approval',
    icon: 'icon-[lucide--hand]',
    title: 'agent.modelRunModeAsk',
    description: 'agent.modelRunModeAskDescription',
  },
  {
    mode: 'auto',
    icon: 'icon-[lucide--zap]',
    title: 'agent.modelRunModeAuto',
    description: 'agent.modelRunModeAutoDescription',
  },
]

const modelSections = computed(() =>
  buildModelMenuSections(modelStore.selections, modelStore.groups, t).map(
    (section) => ({
      id: section.id,
      label: section.label,
      entries: section.items.map((entry): ComposerRadioMenuEntry => {
        const isSavingOption = savingModelId.value === entry.id
        return {
          value: entry.id,
          isSavingOption,
          ariaBusy: isSavingOption || undefined,
          item: {
            label: entry.label,
            description: entry.description,
            trailingIcon: isSavingOption
              ? 'icon-[lucide--loader-circle] text-muted-foreground motion-safe:animate-spin'
              : undefined,
            checked: isSavingOption
              ? undefined
              : modelStore.selectedId === entry.id,
          },
        }
      }),
    }),
  ),
)

const groupedModelSections = computed(() =>
  modelSections.value.length > 1 ? modelSections.value : [],
)
const singleModelSection = computed(() =>
  modelSections.value.length === 1 ? modelSections.value[0] : null,
)

const runModeMenuItems = computed(() =>
  runModeOptions.map((option): ComposerRadioMenuEntry => {
    const isSavingOption = savingMode.value === option.mode
    return {
      value: option.mode,
      isSavingOption,
      ariaBusy: isSavingOption || undefined,
      item: {
        label: t(option.title),
        description: t(option.description),
        icon: option.icon,
        trailingIcon: isSavingOption
          ? 'icon-[lucide--loader-circle] text-muted-foreground motion-safe:animate-spin'
          : undefined,
        checked: isSavingOption ? undefined : runModeStore.mode === option.mode,
      },
    }
  }),
)
</script>

<template>
  <RunModePopover v-if="!showModelTrigger" :open @update:open="onOpenChange" />
  <DropdownMenuRoot v-else :open :modal="false" @update:open="onOpenChange">
    <DropdownMenuTrigger as-child :disabled="isSwitchingThreadModels">
      <Button
        :tooltip="t('agent.modelRunControlTooltip')"
        tooltip-side="top"
        type="button"
        variant="muted-textonly"
        size="md"
        :disabled="isSwitchingThreadModels"
        :class="cn('min-w-0 gap-1.5', open && 'bg-accent')"
      >
        <span class="truncate">{{ selectedModelLabel }}</span
        >&#32;<span class="shrink-0 text-muted-foreground/50">|</span>&#32;<span
          class="shrink-0"
          >{{ runModeTriggerLabel }}</span
        >
        <i
          aria-hidden="true"
          data-testid="model-run-chevron"
          class="icon-[lucide--chevron-down]"
        />
      </Button>
    </DropdownMenuTrigger>
    <MenuContent
      side="top"
      align="end"
      :side-offset="8"
      class="agent-scope w-72 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
    >
      <DropdownMenuRadioGroup
        :model-value="selectedModelValue"
        @update:model-value="onSelectModel"
      >
        <DropdownMenuGroup
          v-for="section in groupedModelSections"
          :key="section.id"
        >
          <ComposerMenuRadioSection
            :label="section.label"
            :entries="section.entries"
            :disabled="isSavingModel"
          />
        </DropdownMenuGroup>
        <ComposerMenuRadioSection
          v-if="singleModelSection"
          :label="singleModelSection.label"
          :entries="singleModelSection.entries"
          :disabled="isSavingModel"
        />
      </DropdownMenuRadioGroup>

      <MenuSeparator />

      <DropdownMenuRadioGroup
        :model-value="runModeStore.mode"
        @update:model-value="onSelectMode"
      >
        <ComposerMenuRadioSection
          :label="t('agent.runPermissions')"
          :entries="runModeMenuItems"
          :disabled="isSavingMode"
        />
      </DropdownMenuRadioGroup>
    </MenuContent>
    <span v-if="open" role="status" class="sr-only">
      {{ statusMessage }}
    </span>
  </DropdownMenuRoot>
</template>
