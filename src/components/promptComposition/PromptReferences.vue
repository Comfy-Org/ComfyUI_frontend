<script setup lang="ts">
import { sortBy, uniqBy } from 'es-toolkit'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Tag from '@comfyorg/design-system/chip/Tag'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'

import type { PromptVariableSample, WiredInput } from './promptComposition'
import {
  promptTokenColors,
  promptTokenIssueColor,
  promptTokenNote
} from './promptEditorUi'
import type { PromptToken, PromptTokenKind } from './promptReferenceFormats'

const {
  tokens,
  variables,
  wiredInputs = [],
  formatLabel,
  readOnly = false
} = defineProps<{
  tokens: readonly PromptToken[]
  variables: PromptVariableSample[]
  wiredInputs?: readonly WiredInput[]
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

function activate(reference: { activatable: boolean; variableId?: string }) {
  if (reference.activatable && reference.variableId)
    emit('activate', reference.variableId)
}

function create(reference: { variableId?: string }) {
  if (reference.variableId) emit('create', reference.variableId)
}

function toReference(token: PromptToken) {
  const variable = variables.find(({ id }) => id === token.variableId)
  const wired = wiredInputs.find(({ id }) => id === token.variableId)
  return {
    ...token,
    label: variable?.label ?? wired?.label ?? token.text,
    issue: token.issue && promptTokenNote(token, formatLabel),
    marker: token.issue
      ? 'icon-[lucide--circle-alert] size-3.5'
      : 'size-2 shrink-0 rounded-full',
    markerStyle: token.issue
      ? { color: promptTokenIssueColor(token) }
      : { backgroundColor: promptTokenColors[token.kind] },
    activatable: !!variable && !token.issue,
    creatable: token.issue === 'missingVariable'
  }
}

const references = computed(() =>
  sortBy(
    uniqBy(
      tokens.filter(({ kind }) => kind !== 'section'),
      (token) => token.text
    ).map(toReference),
    [(reference) => kindOrder.indexOf(reference.kind)]
  )
)
</script>

<template>
  <div
    v-if="references.length || !readOnly"
    class="flex flex-wrap items-center gap-2"
    :aria-label="t('promptComposition.references')"
  >
    <template v-for="reference in references" :key="reference.text">
      <TextTooltip :text="reference.issue ?? ''">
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
          <span v-if="reference.issue" class="sr-only">{{
            reference.issue
          }}</span>
        </Tag>
      </TextTooltip>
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
