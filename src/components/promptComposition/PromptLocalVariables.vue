<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import Textarea from '@comfyorg/design-system/textarea/Textarea'

import { getSlotColor } from '@/constants/slotColors'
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
      class="grid min-w-0 gap-3 rounded-md border border-l-4 border-border p-3 @md:grid-cols-3"
      :style="{
        borderLeftColor: color,
        backgroundColor: `color-mix(in srgb, ${color} 12%, var(--background))`
      }"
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
        <Button
          variant="textonly"
          :disabled="readOnly"
          @click="emit('insert', variable.id)"
          >{{ t('promptComposition.insertAgain') }}</Button
        >
      </div>
      <div class="min-w-0 space-y-2 @md:col-span-2">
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
          class="min-h-24 resize-y rounded-md border-(length:--node-widget-border-width) border-solid border-node-border bg-input font-mono text-(length:--comfy-textarea-font-size) leading-normal focus-visible:ring"
          @update:model-value="updateVariable(variable.id, 'value', $event)"
        />
      </div>
    </div>
  </section>
</template>
