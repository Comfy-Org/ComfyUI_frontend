<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import Textarea from '@comfyorg/design-system/textarea/Textarea'

import { getSlotColor } from '../../src/constants/slotColors'
import type { PromptVariableSample } from './promptComposition'

const variables = defineModel<PromptVariableSample[]>({ required: true })
const { readOnly = false } = defineProps<{ readOnly?: boolean }>()
const emit = defineEmits<{ insert: [variableId: string] }>()
const { t } = useI18n()
const id = useId()
const color = getSlotColor('STRING', 'var(--muted-foreground)')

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
    <div
      v-for="variable in variables"
      :key="variable.id"
      class="grid gap-3 rounded-lg border-l-4 p-3 @md:grid-cols-3"
      :style="{
        borderColor: color,
        backgroundColor: `color-mix(in srgb, ${color} 12%, var(--background))`
      }"
    >
      <div class="space-y-2">
        <label :for="`${id}-${variable.id}-label`" class="text-sm">{{
          t('promptComposition.variableLabel')
        }}</label>
        <Input
          :id="`${id}-${variable.id}-label`"
          :model-value="variable.label"
          :readonly="readOnly"
          @update:model-value="updateVariable(variable.id, 'label', $event)"
        />
        <Button
          variant="textonly"
          :disabled="readOnly"
          @click="emit('insert', variable.id)"
          >{{ t('promptComposition.insertAgain') }}</Button
        >
      </div>
      <div class="space-y-2 @md:col-span-2">
        <label :for="`${id}-${variable.id}-value`" class="text-sm">{{
          t(
            'promptComposition.values',
            { name: variable.label },
            { escapeParameter: false }
          )
        }}</label>
        <Textarea
          :id="`${id}-${variable.id}-value`"
          :model-value="variable.value"
          :readonly="readOnly"
          class="min-h-24"
          @update:model-value="updateVariable(variable.id, 'value', $event)"
        />
      </div>
    </div>
  </section>
</template>
