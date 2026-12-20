<script setup lang="ts">
import { omit } from 'es-toolkit'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Card from '@comfyorg/design-system/card/Card'
import Input from '@comfyorg/design-system/input/Input'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import Menu from '@comfyorg/design-system/menu/Menu'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import { cn } from '@comfyorg/tailwind-utils'

import AppSingleSelect from '@/components/common/AppSingleSelect.vue'

import type {
  BatchPolicy,
  PromptLibraryEntry,
  PromptVariableSample,
} from './promptComposition'
import { promptTextareaClass } from './promptEditorUi'

const variables = defineModel<PromptVariableSample[]>({ required: true })
const {
  readOnly = false,
  referencedIds,
  selectedId,
  color,
  library = [],
} = defineProps<{
  readOnly?: boolean
  referencedIds: string[]
  selectedId?: string
  color: string
  library?: readonly PromptLibraryEntry[]
}>()
const emit = defineEmits<{
  insert: [variableId: string]
  remove: [variableId: string]
  save: [variableId: string]
}>()
const { t } = useI18n()
const id = useId()
const selectedVariables = computed(() =>
  variables.value.filter(({ id }) => id === selectedId),
)
const batchOptions = computed(() =>
  (['single', 'hold', 'cycle', 'random'] as const).map((value) => ({
    name: t(`promptComposition.batch.${value}`),
    value,
  })),
)

function setBatch(variableId: string, value: string | number | undefined) {
  if (readOnly) return
  variables.value = variables.value.map((variable) => {
    if (variable.id !== variableId) return variable
    return isBatchPolicy(value)
      ? { ...variable, batch: value }
      : omit(variable, ['batch'])
  })
}

function isBatchPolicy(value: unknown): value is BatchPolicy {
  return value === 'hold' || value === 'cycle' || value === 'random'
}

function savedValue({ library: name, value }: PromptVariableSample) {
  const saved = name && library.find((entry) => entry.name === name)
  return saved && saved.value !== value ? saved.value : undefined
}

function updateVariable(
  variableId: string,
  field: 'label' | 'value',
  value: string | number | undefined,
) {
  if (readOnly) return
  variables.value = variables.value.map((variable) =>
    variable.id === variableId
      ? { ...variable, [field]: String(value ?? '') }
      : variable,
  )
}

function variableActions(variable: PromptVariableSample): MenuItem[] {
  const saved = savedValue(variable)
  return [
    {
      label: t('promptComposition.insertAgain'),
      description: `[[${variable.id}]]`,
      icon: 'icon-[lucide--text-cursor-input]',
      command: () => emit('insert', variable.id),
    },
    {
      label: t('promptComposition.library.save'),
      icon: 'icon-[lucide--bookmark-plus]',
      command: () => emit('save', variable.id),
    },
    ...(saved === undefined
      ? []
      : [
          {
            label: t('promptComposition.library.useSaved'),
            icon: 'icon-[lucide--history]',
            command: () => updateVariable(variable.id, 'value', saved),
          },
        ]),
    {
      label: t('promptComposition.removeVariable'),
      icon: 'icon-[lucide--trash-2]',
      variant: 'destructive' as const,
      disabled: referencedIds.includes(variable.id),
      command: () => emit('remove', variable.id),
    },
  ]
}

function focusVariable(variableId: string) {
  document.getElementById(`${id}-${variableId}-value`)?.focus()
}

defineExpose({ focusVariable })
</script>

<template>
  <section
    v-if="selectedVariables.length"
    :aria-label="t('promptComposition.variables')"
    class="space-y-2"
  >
    <Card
      v-for="variable in selectedVariables"
      :key="variable.id"
      surface="secondary"
      class="min-w-0 space-y-2 p-2"
    >
      <div class="flex min-w-0 items-center gap-2">
        <i
          class="size-2 shrink-0 rounded-full"
          :style="{ backgroundColor: color }"
          aria-hidden="true"
        />
        <Input
          :model-value="variable.label"
          :readonly="readOnly"
          :aria-label="t('promptComposition.variableLabel')"
          class="h-8 flex-1 rounded-md border-(length:--node-widget-border-width) border-solid border-node-border bg-input px-3 focus-visible:ring"
          :style="{ color }"
          @update:model-value="updateVariable(variable.id, 'label', $event)"
        />
        <AppSingleSelect
          :model-value="variable.batch ?? 'single'"
          :options="batchOptions"
          :disabled="readOnly"
          size="md"
          :accessible-label="
            t(
              'promptComposition.batchFor',
              { name: variable.label },
              { escapeParameter: false },
            )
          "
          class="w-40 shrink-0"
          @update:model-value="setBatch(variable.id, $event)"
        />
        <Menu
          v-if="!readOnly"
          :items="variableActions(variable)"
          :label="
            t(
              'promptComposition.variableActions',
              { name: variable.label },
              { escapeParameter: false },
            )
          "
        >
          <template #trigger>
            <Button
              variant="textonly"
              size="icon"
              class="shrink-0"
              :aria-label="
                t(
                  'promptComposition.variableActions',
                  { name: variable.label },
                  { escapeParameter: false },
                )
              "
            >
              <i class="icon-[lucide--ellipsis]" aria-hidden="true" />
            </Button>
          </template>
        </Menu>
      </div>
      <Textarea
        :id="`${id}-${variable.id}-value`"
        :model-value="variable.value"
        :readonly="readOnly"
        :aria-label="
          t(
            variable.batch
              ? 'promptComposition.batchValues'
              : 'promptComposition.values',
            { name: variable.label },
            { escapeParameter: false },
          )
        "
        :class="cn(promptTextareaClass, 'min-h-16')"
        @update:model-value="updateVariable(variable.id, 'value', $event)"
      />
    </Card>
  </section>
</template>
