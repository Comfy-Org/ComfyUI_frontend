<script setup lang="ts">
import { uniqBy } from 'es-toolkit'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import type { PromptVariableSample } from './promptComposition'
import { promptTokenColors } from './promptEditorUi'
import type { PromptToken } from './promptReferenceFormats'

const {
  tokens,
  variables,
  formatLabel,
  readOnly = false
} = defineProps<{
  tokens: readonly PromptToken[]
  variables: PromptVariableSample[]
  formatLabel?: string
  readOnly?: boolean
}>()
const emit = defineEmits<{
  activate: [variableId: string]
  create: [variableId: string]
}>()
const { t } = useI18n()

function describe(token: PromptToken) {
  if (token.issue === 'missingVariable')
    return t('promptComposition.missingVariable')
  if (token.issue === 'unclosed') return t('promptComposition.unclosedTag')
  if (token.issue === 'outOfRange')
    return token.max === undefined
      ? t('promptComposition.countsFromOne', { format: formatLabel })
      : t(
          'promptComposition.outOfRange',
          { format: formatLabel, count: token.max },
          token.max
        )
  return t(`promptComposition.tokenKind.${token.kind}`)
}

const references = computed(() =>
  uniqBy(tokens, (token) => token.text).map((token) => {
    const color = token.issue
      ? 'var(--destructive)'
      : promptTokenColors[token.kind]
    return {
      ...token,
      label:
        variables.find((variable) => variable.id === token.variableId)?.label ??
        token.text,
      description: describe(token),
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
    <template v-for="reference in references" :key="reference.text">
      <Button
        v-if="reference.variableId && !reference.issue"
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
        {{ reference.text }}
        <span class="text-xs text-muted-foreground">{{
          reference.description
        }}</span>
        <Button
          v-if="reference.variableId"
          variant="textonly"
          :disabled="readOnly"
          :aria-label="
            t('promptComposition.createVariable', {
              name: reference.variableId
            })
          "
          @click="emit('create', reference.variableId)"
          >{{ t('promptComposition.create') }}</Button
        >
      </span>
    </template>
  </div>
</template>
