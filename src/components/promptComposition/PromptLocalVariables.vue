<script setup lang="ts">
import { omit } from 'es-toolkit'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Card from '@comfyorg/design-system/card/Card'
import Input from '@comfyorg/design-system/input/Input'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import { cn } from '@comfyorg/tailwind-utils'

import AppSingleSelect from '@/components/common/AppSingleSelect.vue'

import type {
  BatchPolicy,
  PromptLibraryEntry,
  PromptVariableSample
} from './promptComposition'
import { promptTextareaClass } from './promptEditorUi'

const variables = defineModel<PromptVariableSample[]>({ required: true })
const {
  readOnly = false,
  referencedIds,
  library = []
} = defineProps<{
  readOnly?: boolean
  referencedIds: string[]
  library?: readonly PromptLibraryEntry[]
}>()
const emit = defineEmits<{
  insert: [variableId: string]
  remove: [variableId: string]
  save: [variableId: string]
}>()
const { t } = useI18n()
const id = useId()
const batchOptions = computed(() =>
  (['single', 'hold', 'cycle', 'random'] as const).map((value) => ({
    name: t(`promptComposition.batch.${value}`),
    value
  }))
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
  value: string | number | undefined
) {
  if (readOnly) return
  variables.value = variables.value.map((variable) =>
    variable.id === variableId
      ? { ...variable, [field]: String(value ?? '') }
      : variable
  )
}

function focusVariable(variableId: string) {
  document.getElementById(`${id}-${variableId}-value`)?.focus()
}

defineExpose({ focusVariable })
</script>

<template>
  <section
    v-if="variables.length"
    :aria-label="t('promptComposition.variables')"
    class="space-y-4 border-t border-border pt-4"
  >
    <h2 class="font-medium">{{ t('promptComposition.variables') }}</h2>
    <Card
      v-for="variable in variables"
      :key="variable.id"
      surface="secondary"
      class="grid min-w-0 gap-3 p-3 @md:grid-cols-3"
    >
      <div class="min-w-0 space-y-2">
        <label :for="`${id}-${variable.id}-label`" class="text-sm">{{
          t('promptComposition.variableLabel')
        }}</label>
        <Input
          :id="`${id}-${variable.id}-label`"
          :model-value="variable.label"
          :readonly="readOnly"
          class="rounded-md border-(length:--node-widget-border-width) border-solid border-node-border bg-input focus-visible:ring"
          @update:model-value="updateVariable(variable.id, 'label', $event)"
        />
        <code class="block text-xs break-all text-muted-foreground">{{
          `[[${variable.id}]]`
        }}</code>
        <Button
          variant="textonly"
          :disabled="readOnly"
          @click="emit('insert', variable.id)"
          >{{ t('promptComposition.insertAgain') }}</Button
        >
        <Button
          variant="textonly"
          :disabled="readOnly || referencedIds.includes(variable.id)"
          @click="emit('remove', variable.id)"
          >{{ t('promptComposition.removeVariable') }}</Button
        >
        <Button
          variant="textonly"
          :disabled="readOnly"
          @click="emit('save', variable.id)"
          >{{ t('promptComposition.library.save') }}</Button
        >
        <Button
          v-if="savedValue(variable) !== undefined"
          variant="textonly"
          :disabled="readOnly"
          @click="updateVariable(variable.id, 'value', savedValue(variable))"
          >{{ t('promptComposition.library.useSaved') }}</Button
        >
      </div>
      <div class="min-w-0 space-y-2 @md:col-span-2">
        <div class="flex items-center justify-between gap-2">
          <label :for="`${id}-${variable.id}-value`" class="text-sm">{{
            t(
              variable.batch
                ? 'promptComposition.batchValues'
                : 'promptComposition.values',
              { name: variable.label },
              { escapeParameter: false }
            )
          }}</label>
          <AppSingleSelect
            :model-value="variable.batch ?? 'single'"
            :options="batchOptions"
            :disabled="readOnly"
            :accessible-label="
              t(
                'promptComposition.batchFor',
                { name: variable.label },
                { escapeParameter: false }
              )
            "
            class="w-44"
            @update:model-value="setBatch(variable.id, $event)"
          />
        </div>
        <Textarea
          :id="`${id}-${variable.id}-value`"
          :model-value="variable.value"
          :readonly="readOnly"
          :class="cn(promptTextareaClass, 'min-h-24')"
          @update:model-value="updateVariable(variable.id, 'value', $event)"
        />
      </div>
    </Card>
  </section>
</template>
