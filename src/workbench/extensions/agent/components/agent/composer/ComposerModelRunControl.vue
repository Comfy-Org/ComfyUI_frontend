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

function onSelectModel(value: string): void {
  if (!models.some((option) => option.id === value)) return
  selectedModelId.value = value
}

async function onSelectMode(value: string): Promise<void> {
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
        <span class="truncate">{{ selectedModel?.label }}</span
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
        :model-value="selectedModel?.id ?? ''"
        @update:model-value="
          typeof $event === 'string' && onSelectModel($event)
        "
      >
        <DropdownMenuLabel class="px-3 py-1.5 text-xs text-muted-foreground">
          {{ t('agent.model') }}
        </DropdownMenuLabel>
        <MenuRadioItem
          v-for="model in models"
          :key="model.id"
          :value="model.id"
          class="items-start [&>i]:mt-0.5"
        >
          <MenuItemContent
            :item="{
              label: model.label,
              description: model.description,
              checked: selectedModel?.id === model.id
            }"
            :has-submenu="false"
          />
        </MenuRadioItem>
      </DropdownMenuRadioGroup>

      <MenuSeparator />

      <DropdownMenuRadioGroup
        :model-value="store.mode"
        @update:model-value="typeof $event === 'string' && onSelectMode($event)"
      >
        <DropdownMenuLabel class="px-3 py-1.5 text-xs text-muted-foreground">
          {{ t('agent.runPermissions') }}
        </DropdownMenuLabel>
        <MenuRadioItem
          v-for="option in runModeOptions"
          :key="option.mode"
          :value="option.mode"
          :disabled="savingMode !== null"
          :aria-busy="savingMode === option.mode || undefined"
          :class="
            cn(
              'items-start [&>i]:mt-0.5',
              savingMode === option.mode && 'data-disabled:opacity-100'
            )
          "
          @select.prevent
        >
          <MenuItemContent
            :item="{
              label: t(option.title),
              description: t(option.description),
              icon: option.icon,
              trailingIcon:
                savingMode === option.mode
                  ? 'icon-[lucide--loader-circle] text-muted-foreground motion-safe:animate-spin'
                  : undefined,
              checked:
                savingMode === option.mode
                  ? undefined
                  : store.mode === option.mode
            }"
            :has-submenu="false"
          />
        </MenuRadioItem>
      </DropdownMenuRadioGroup>
    </MenuContent>
    <span v-if="open" role="status" class="sr-only">
      {{ savingMode === null ? '' : t('g.saving') }}
    </span>
  </DropdownMenuRoot>
</template>
