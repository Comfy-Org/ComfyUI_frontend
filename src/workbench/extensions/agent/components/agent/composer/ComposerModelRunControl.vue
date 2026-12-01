<script setup lang="ts">
import {
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import MenuContent from '@comfyorg/design-system/menu/MenuContent'
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import MenuItemContent from '@comfyorg/design-system/menu/MenuItemContent'
import MenuRadioItem from '@comfyorg/design-system/menu/MenuRadioItem'
import MenuSeparator from '@comfyorg/design-system/menu/MenuSeparator'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAgentModelSelectionStore } from '@/workbench/extensions/agent/stores/agent/agentModelSelectionStore'
import type { AgentRunModeValue } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'
import { useAgentRunModeStore } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'

import {
  buildModelMenuSections,
  localizeModelLabel
} from './modelSelectionDisplay'

const { t } = useI18n()
const modelStore = useAgentModelSelectionStore()
const runModeStore = useAgentRunModeStore()
const toast = useToast()

const open = ref(false)
const savingMode = ref<AgentRunModeValue | null>(null)
const savingModelId = ref<string | null>(null)
let openCount = 0

function onOpenChange(next: boolean): void {
  open.value = next
  if (next) openCount += 1
}

async function onSelectModel(value: unknown): Promise<void> {
  if (typeof value !== 'string') return
  if (savingModelId.value !== null) return
  if (!modelStore.selections.some((option) => option.id === value)) return

  const openedAs = openCount
  savingModelId.value = value
  try {
    const outcome = await modelStore.save(value)
    switch (outcome.status) {
      case 'saved':
        if (openedAs === openCount) open.value = false
        return
      case 'superseded':
        return
      case 'unavailable':
        toast.error(t('agent.modelUnavailable'))
        return
      case 'disabled':
      case 'not_supported':
        toast.error(t('agent.modelSelectionDisabled'))
        return
      case 'failed':
        reportError(outcome.cause, {
          surface: 'agent',
          errorType: 'agent_model_selection_save_failure'
        })
        toast.error(t('agent.modelSaveFailed'))
        return
    }
  } finally {
    savingModelId.value = null
  }
}

async function onRetryLoadModels(): Promise<void> {
  await modelStore.retry()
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
        to: match.mode
      })
    if (openedAs === openCount) open.value = false
  } catch (error) {
    reportError(error, {
      surface: 'agent',
      errorType: 'agent_run_mode_save_failure'
    })
    toast.error(t('agent.runModeSaveFailed'))
  } finally {
    savingMode.value = null
  }
}

const showModelTrigger = computed(() => modelStore.hasModels)
const showModelLoading = computed(
  () => modelStore.phase === 'loading' && !modelStore.hasModels
)
const showModelError = computed(() => modelStore.phase === 'error')
const showModelSection = computed(
  () => showModelTrigger.value || showModelLoading.value || showModelError.value
)

const selectedModelLabel = computed(() =>
  modelStore.selectedModel
    ? localizeModelLabel(modelStore.selectedModel, t)
    : ''
)
const selectedModelValue = computed(() => modelStore.selectedId ?? '')
const isSavingMode = computed(() => savingMode.value !== null)
const isSavingModel = computed(() => savingModelId.value !== null)
const statusMessage = computed(() => {
  if (savingMode.value !== null || savingModelId.value !== null)
    return t('g.saving')
  if (showModelLoading.value) return t('agent.modelLoading')
  return ''
})

const TRIGGER_LABEL_KEYS: Record<AgentRunModeValue, string> = {
  ask_approval: 'agent.runModeTriggerAsk',
  auto: 'agent.runModeTriggerAuto',
  auto_limited: 'agent.runModeTriggerAutoLimit'
}

const runModeTriggerLabel = computed(() =>
  t(TRIGGER_LABEL_KEYS[runModeStore.mode])
)

const TRIGGER_TOOLTIP_KEYS: Record<AgentRunModeValue, string> = {
  ask_approval: 'agent.runModeTriggerAskTooltip',
  auto: 'agent.runModeTriggerAutoTooltip',
  auto_limited: 'agent.runModeTriggerAutoLimitTooltip'
}

const triggerTooltip = computed(() => {
  const runModeTooltip = t(TRIGGER_TOOLTIP_KEYS[runModeStore.mode])
  if (!showModelTrigger.value) return runModeTooltip
  return t('agent.modelRunControlTooltip', {
    model: t('agent.changeModel'),
    runMode: runModeTooltip
  })
})

const runModeOptions: {
  mode: AgentRunModeValue
  icon: string
  title: string
  description: string
}[] = [
  {
    mode: 'ask_approval',
    icon: 'icon-[lucide--hand]',
    title: 'agent.runModeAsk',
    description: 'agent.runModeAskDescription'
  },
  {
    mode: 'auto',
    icon: 'icon-[lucide--zap]',
    title: 'agent.runModeAuto',
    description: 'agent.runModeAutoDescription'
  }
]

const modelSections = computed(() =>
  buildModelMenuSections(modelStore.selections, modelStore.groups, t).map(
    (section) => ({
      id: section.id,
      label: section.label,
      entries: section.items.map((entry) => {
        const isSavingOption = savingModelId.value === entry.id
        return {
          id: entry.id,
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
              : modelStore.selectedId === entry.id
          }
        }
      })
    })
  )
)

const hasMultipleModelSections = computed(() => modelSections.value.length > 1)

const runModeMenuItems = computed(() =>
  runModeOptions.map((option) => {
    const isSavingOption = savingMode.value === option.mode
    return {
      mode: option.mode,
      isSavingOption,
      ariaBusy: isSavingOption || undefined,
      item: {
        label: t(option.title),
        description: t(option.description),
        icon: option.icon,
        trailingIcon: isSavingOption
          ? 'icon-[lucide--loader-circle] text-muted-foreground motion-safe:animate-spin'
          : undefined,
        checked: isSavingOption ? undefined : runModeStore.mode === option.mode
      }
    }
  })
)
</script>

<template>
  <DropdownMenuRoot :open :modal="false" @update:open="onOpenChange">
    <DropdownMenuTrigger as-child>
      <Button
        :tooltip="triggerTooltip"
        type="button"
        variant="muted-textonly"
        size="md"
        :class="cn('min-w-0 gap-1.5', open && 'bg-accent')"
      >
        <template v-if="showModelTrigger">
          <span class="truncate">{{ selectedModelLabel }}</span
          >&#32;<span class="shrink-0 text-muted-foreground/50">|</span
          >&#32;</template
        ><span class="shrink-0">{{ runModeTriggerLabel }}</span>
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
      <template v-if="showModelSection">
        <DropdownMenuRadioGroup
          v-if="showModelTrigger"
          :model-value="selectedModelValue"
          @update:model-value="onSelectModel"
        >
          <template v-if="hasMultipleModelSections">
            <DropdownMenuGroup
              v-for="section in modelSections"
              :key="section.id"
            >
              <DropdownMenuLabel
                class="px-3 py-1.5 text-xs text-muted-foreground"
              >
                {{ section.label }}
              </DropdownMenuLabel>
              <MenuRadioItem
                v-for="entry in section.entries"
                :key="entry.id"
                :value="entry.id"
                :disabled="isSavingModel"
                :aria-busy="entry.ariaBusy"
                :class="
                  cn(
                    'items-start [&>i]:mt-0.5',
                    entry.isSavingOption && 'data-disabled:opacity-100'
                  )
                "
                @select.prevent
              >
                <MenuItemContent :item="entry.item" :has-submenu="false" />
              </MenuRadioItem>
            </DropdownMenuGroup>
          </template>
          <template v-else-if="modelSections.length === 1">
            <DropdownMenuLabel
              class="px-3 py-1.5 text-xs text-muted-foreground"
            >
              {{ modelSections[0].label }}
            </DropdownMenuLabel>
            <MenuRadioItem
              v-for="entry in modelSections[0].entries"
              :key="entry.id"
              :value="entry.id"
              :disabled="isSavingModel"
              :aria-busy="entry.ariaBusy"
              :class="
                cn(
                  'items-start [&>i]:mt-0.5',
                  entry.isSavingOption && 'data-disabled:opacity-100'
                )
              "
              @select.prevent
            >
              <MenuItemContent :item="entry.item" :has-submenu="false" />
            </MenuRadioItem>
          </template>
        </DropdownMenuRadioGroup>

        <div v-else-if="showModelLoading">
          <DropdownMenuLabel class="px-3 py-1.5 text-xs text-muted-foreground">
            {{ t('agent.model') }}
          </DropdownMenuLabel>
          <div
            class="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground"
          >
            <i
              aria-hidden="true"
              class="icon-[lucide--loader-circle] size-3.5 motion-safe:animate-spin"
            />
            <span>{{ t('agent.modelLoading') }}</span>
          </div>
        </div>

        <div v-if="showModelError">
          <DropdownMenuLabel
            v-if="!showModelTrigger"
            class="px-3 py-1.5 text-xs text-muted-foreground"
          >
            {{ t('agent.model') }}
          </DropdownMenuLabel>
          <div class="px-3 py-1.5 text-xs text-muted-foreground">
            {{ t('agent.modelLoadError') }}
          </div>
          <MenuItem @select.prevent="onRetryLoadModels">
            <MenuItemContent
              :item="{
                label: t('g.retry'),
                icon: 'icon-[lucide--refresh-cw]'
              }"
              :has-submenu="false"
            />
          </MenuItem>
        </div>

        <MenuSeparator />
      </template>

      <DropdownMenuRadioGroup
        :model-value="runModeStore.mode"
        @update:model-value="onSelectMode"
      >
        <DropdownMenuLabel class="px-3 py-1.5 text-xs text-muted-foreground">
          {{ t('agent.runPermissions') }}
        </DropdownMenuLabel>
        <MenuRadioItem
          v-for="entry in runModeMenuItems"
          :key="entry.mode"
          :value="entry.mode"
          :disabled="isSavingMode"
          :aria-busy="entry.ariaBusy"
          :class="
            cn(
              'items-start [&>i]:mt-0.5',
              entry.isSavingOption && 'data-disabled:opacity-100'
            )
          "
          @select.prevent
        >
          <MenuItemContent :item="entry.item" :has-submenu="false" />
        </MenuRadioItem>
      </DropdownMenuRadioGroup>
    </MenuContent>
    <span v-if="open" role="status" class="sr-only">
      {{ statusMessage }}
    </span>
  </DropdownMenuRoot>
</template>
