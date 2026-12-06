<script setup lang="ts">
import { sortBy, uniqBy } from 'es-toolkit'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Tag from '@comfyorg/design-system/chip/Tag'

import type { PromptVariableSample } from './promptComposition'
import { promptTokenColors } from './promptEditorUi'
import type { PromptToken, PromptTokenKind } from './promptReferenceFormats'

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
  add: []
}>()
const { t } = useI18n()
const kindOrder: PromptTokenKind[] = [
  'variable',
  'image',
  'video',
  'audio',
  'subject',
  'object',
  'control'
]

function describeIssue(token: PromptToken) {
  if (!token.issue) return undefined
  if (token.issue === 'missingVariable')
    return t('promptComposition.missingVariable')
  if (token.issue === 'unclosed') return t('promptComposition.unclosedTag')
  return token.max === undefined
    ? t('promptComposition.countsFromOne', { format: formatLabel })
    : t(
        'promptComposition.outOfRange',
        { format: formatLabel, count: token.max },
        token.max
      )
}

function activate(reference: { activatable: boolean; variableId?: string }) {
  if (reference.activatable && reference.variableId)
    emit('activate', reference.variableId)
}

function create(reference: { variableId?: string }) {
  if (reference.variableId) emit('create', reference.variableId)
}

function toReference(token: PromptToken) {
  return {
    ...token,
    label:
      variables.find((variable) => variable.id === token.variableId)?.label ??
      token.text,
    issue: describeIssue(token),
    marker: token.issue
      ? 'icon-[lucide--circle-alert] size-3.5 text-destructive'
      : 'size-2 shrink-0 rounded-full',
    markerStyle: token.issue
      ? undefined
      : { backgroundColor: promptTokenColors[token.kind] },
    activatable: !!token.variableId && !token.issue,
    creatable: token.issue === 'missingVariable'
  }
}

const references = computed(() =>
  sortBy(uniqBy(tokens, (token) => token.text).map(toReference), [
    (reference) => kindOrder.indexOf(reference.kind)
  ])
)
</script>

<template>
  <div
    v-if="references.length || !readOnly"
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
            :class="reference.marker"
            :style="reference.markerStyle"
            aria-hidden="true"
          />
        </template>
        <span v-if="reference.issue" class="truncate text-destructive">{{
          reference.issue
        }}</span>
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
    <Tag
      v-if="!readOnly"
      label=""
      shape="rounded"
      interactive
      class="size-6 gap-0 px-0"
      :aria-label="t('promptComposition.addVariable')"
      @click="emit('add')"
    >
      <template #icon>
        <i class="icon-[lucide--plus] size-3.5" aria-hidden="true" />
      </template>
    </Tag>
  </div>
</template>
