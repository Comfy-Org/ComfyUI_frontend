<script setup lang="ts">
import { uniqBy } from 'es-toolkit'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Tag from '@comfyorg/design-system/chip/Tag'
import { cn } from '@comfyorg/tailwind-utils'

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

function activate(reference: { activatable: boolean; variableId?: string }) {
  if (reference.activatable && reference.variableId)
    emit('activate', reference.variableId)
}

function create(reference: { variableId?: string }) {
  if (reference.variableId) emit('create', reference.variableId)
}

const references = computed(() =>
  uniqBy(tokens, (token) => token.text).map((token) => {
    return {
      ...token,
      label:
        variables.find((variable) => variable.id === token.variableId)?.label ??
        token.text,
      description: describe(token),
      color: promptTokenColors[token.kind],
      activatable: !!token.variableId && !token.issue,
      creatable: token.issue === 'missingVariable'
    }
  })
)
</script>

<template>
  <div
    v-if="references.length"
    class="flex flex-wrap items-center gap-2"
    :aria-label="t('promptComposition.references')"
  >
    <template v-for="reference in references" :key="reference.text">
      <Tag
        :label="reference.label"
        shape="rounded"
        :interactive="reference.activatable"
        @click="activate(reference)"
      >
        <template #icon>
          <i
            v-if="reference.issue"
            class="icon-[lucide--circle-alert] size-3.5 text-destructive"
            aria-hidden="true"
          />
          <span
            v-else
            class="size-2 shrink-0 rounded-full"
            :style="{ backgroundColor: reference.color }"
            aria-hidden="true"
          />
        </template>
        <span
          :class="
            cn(
              'truncate text-muted-foreground',
              reference.issue && 'text-destructive'
            )
          "
          >{{ reference.description }}</span
        >
      </Tag>
      <Button
        v-if="reference.creatable"
        variant="textonly"
        size="sm"
        :disabled="readOnly"
        :aria-label="
          t('promptComposition.createVariable', { name: reference.variableId })
        "
        @click="create(reference)"
        >{{ t('promptComposition.create') }}</Button
      >
    </template>
  </div>
</template>
