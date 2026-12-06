<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import { getSlotColor } from '@/constants/slotColors'
import type { PromptVariableSample } from './promptComposition'
import { promptReferences } from './promptComposition'

const { text, variables, mediaSyntax } = defineProps<{
  text: string
  variables: PromptVariableSample[]
  mediaSyntax: boolean
}>()
const emit = defineEmits<{ activate: [variableId: string] }>()
const { t } = useI18n()
const references = computed(() =>
  promptReferences(text, { mediaSyntax }).map((reference) => {
    const color = getSlotColor(reference.type, 'var(--muted-foreground)')
    return {
      ...reference,
      resolved: variables.some(
        (variable) => variable.id === reference.variableId
      ),
      label:
        variables.find((variable) => variable.id === reference.variableId)
          ?.label ?? reference.variableId,
      style: {
        borderColor: color,
        backgroundColor: `color-mix(in srgb, ${color} 12%, var(--background))`
      }
    }
  })
)
</script>

<template>
  <div
    v-if="references.length"
    class="flex flex-wrap gap-2"
    :aria-label="t('promptComposition.references')"
  >
    <template v-for="reference in references" :key="reference.token">
      <Button
        v-if="reference.variableId && reference.resolved"
        variant="secondary"
        class="border-l-4"
        :style="reference.style"
        @click="emit('activate', reference.variableId)"
      >
        <i class="icon-[lucide--text]" aria-hidden="true" />
        {{ reference.label }}
        <span class="text-xs text-muted-foreground">{{
          t('promptComposition.localText')
        }}</span>
      </Button>
      <span
        v-else
        class="inline-flex items-center gap-2 rounded-md border-l-4 px-3 py-2 text-sm"
        :style="reference.style"
      >
        {{ reference.token }}
        <span class="text-xs text-muted-foreground">{{
          t(
            reference.type === 'STRING'
              ? 'promptComposition.missingVariable'
              : `promptComposition.${reference.type}`
          )
        }}</span>
      </span>
    </template>
  </div>
</template>
