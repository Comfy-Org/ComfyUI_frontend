<script setup lang="ts">
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import MenuContent from '@comfyorg/design-system/menu/MenuContent'
import MenuItemContent from '@comfyorg/design-system/menu/MenuItemContent'
import MenuRadioItem from '@comfyorg/design-system/menu/MenuRadioItem'
import MenuSeparator from '@comfyorg/design-system/menu/MenuSeparator'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useToast } from '@/components/ui/toast/toastStore'
import type { AgentRunModeValue } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'
import { useAgentRunModeStore } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'

import type { ComposerModelOption } from './composerModelFixture'
import {
  COMPOSER_MODEL_FIXTURE,
  DEFAULT_COMPOSER_MODEL_ID
} from './composerModelFixture'

const { models = COMPOSER_MODEL_FIXTURE } = defineProps<{
  models?: readonly ComposerModelOption[]
}>()

const selectedModelId = defineModel<string>('modelId', {
  default: DEFAULT_COMPOSER_MODEL_ID
})

const { t } = useI18n()
const store = useAgentRunModeStore()
const toast = useToast()

const open = ref(false)
const savingMode = ref<AgentRunModeValue | null>(null)
let openCount = 0

function onOpenChange(next: boolean): void {
  open.value = next
  if (next) openCount += 1
}

function onSelectModel(value: unknown): void {
  if (typeof value !== 'string') return
  if (!models.some((option) => option.id === value)) return
  selectedModelId.value = value
}

async function onSelectMode(value: unknown): Promise<void> {
  if (typeof value !== 'string') return
  const match = runModeOptions.find((option) => option.mode === value)
  if (!match || savingMode.value !== null) return

  const openedAs = openCount
  const previousMode = store.mode
  savingMode.value = match.mode
  try {
    await store.save(match.mode, null)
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

const selectedModel = computed(
  () =>
    models.find((option) => option.id === selectedModelId.value) ?? models[0]
)

const selectedModelLabel = computed(() => selectedModel.value?.label ?? '')
const selectedModelValue = computed(() => selectedModel.value?.id ?? '')
const isSaving = computed(() => savingMode.value !== null)
const statusMessage = computed(() =>
  savingMode.value === null ? '' : t('g.saving')
)

const TRIGGER_LABEL_KEYS: Record<AgentRunModeValue, string> = {
  ask_approval: 'agent.runModeTriggerAsk',
  auto: 'agent.runModeTriggerAuto',
  auto_limited: 'agent.runModeTriggerAutoLimit'
}

const runModeTriggerLabel = computed(() => t(TRIGGER_LABEL_KEYS[store.mode]))

const TRIGGER_TOOLTIP_KEYS: Record<AgentRunModeValue, string> = {
  ask_approval: 'agent.runModeTriggerAskTooltip',
  auto: 'agent.runModeTriggerAutoTooltip',
  auto_limited: 'agent.runModeTriggerAutoLimitTooltip'
}

const triggerTooltip = computed(() =>
  t('agent.modelRunControlTooltip', {
    model: t('agent.changeModel'),
    runMode: t(TRIGGER_TOOLTIP_KEYS[store.mode])
  })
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

const modelMenuItems = computed(() =>
  models.map((model) => ({
    id: model.id,
    item: {
      label: model.label,
      description: model.description,
      checked: selectedModel.value?.id === model.id
    }
  }))
)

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
        checked: isSavingOption ? undefined : store.mode === option.mode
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
        <DropdownMenuLabel class="px-3 py-1.5 text-xs text-muted-foreground">
          {{ t('agent.model') }}
        </DropdownMenuLabel>
        <MenuRadioItem
          v-for="entry in modelMenuItems"
          :key="entry.id"
          :value="entry.id"
          class="items-start [&>i]:mt-0.5"
        >
          <MenuItemContent :item="entry.item" :has-submenu="false" />
        </MenuRadioItem>
      </DropdownMenuRadioGroup>

      <MenuSeparator />

      <DropdownMenuRadioGroup
        :model-value="store.mode"
        @update:model-value="onSelectMode"
      >
        <DropdownMenuLabel class="px-3 py-1.5 text-xs text-muted-foreground">
          {{ t('agent.runPermissions') }}
        </DropdownMenuLabel>
        <MenuRadioItem
          v-for="entry in runModeMenuItems"
          :key="entry.mode"
          :value="entry.mode"
          :disabled="isSaving"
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
