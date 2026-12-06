<script setup lang="ts">
import { omit } from 'es-toolkit'
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import PropertiesAccordionItem from '@comfyorg/design-system/accordion/PropertiesAccordionItem'
import Button from '@comfyorg/design-system/button/Button'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import { cn } from '@comfyorg/tailwind-utils'

import AppSingleSelect from '@/components/common/AppSingleSelect.vue'
import { useTextareaView } from '@/composables/useTextareaView'
import TextareaAutocomplete from '@/renderer/extensions/textEditor/components/TextareaAutocomplete.vue'

import PromptLocalVariables from './PromptLocalVariables.vue'
import PromptReferences from './PromptReferences.vue'
import PromptSampleOutput from './PromptSampleOutput.vue'
import PromptTokenHighlights from './PromptTokenHighlights.vue'
import type { PromptCompositionDocument } from './promptComposition'
import { localVariableIds, previewPromptSamples } from './promptComposition'
import { promptHistoryAction, promptTextareaClass } from './promptEditorUi'
import {
  promptReferenceFormats,
  promptTokens,
  referenceFormat,
  referenceSuggestions
} from './promptReferenceFormats'

const draft = defineModel<PromptCompositionDocument>({
  required: true
})
const {
  readOnly = false,
  canUndo = false,
  canRedo = false,
  teleported = false
} = defineProps<{
  readOnly?: boolean
  canUndo?: boolean
  canRedo?: boolean
  teleported?: boolean
}>()
const emit = defineEmits<{ undo: []; redo: [] }>()
const { t } = useI18n()
const id = useId()
const editor = useTemplateRef('editor')
const variableEditor = useTemplateRef('variableEditor')
const scrollTop = ref(0)
const syntaxCollapsed = ref(true)
const previewCollapsed = ref(true)
const selection = ref({ start: 0, end: 0 })
const preview = computed(() =>
  previewPromptSamples(draft.value.text, draft.value.variables)
)
const referencedIds = computed(() => localVariableIds(draft.value.text))
const format = computed(() => referenceFormat(draft.value.referenceFormat))
const tokens = computed(() =>
  promptTokens(
    draft.value.text,
    new Set(draft.value.variables.map(({ id }) => id)),
    format.value?.id
  )
)
const formatOptions = computed(() => [
  { name: t('promptComposition.noFormat'), value: 'none' },
  ...promptReferenceFormats.map(({ id, label }) => ({ name: label, value: id }))
])
const completions = computed(() => {
  const variables = draft.value.variables
  const formatId = format.value?.id
  const modelReferences = formatId
    ? [
        {
          key: 'model-references',
          trigger: { open: '<', close: '>' },
          suggest: (query: string) =>
            referenceSuggestions(formatId, query).map(({ kind, insert }) => ({
              label: insert,
              insert,
              detail: t(`promptComposition.tokenKind.${kind}`)
            }))
        }
      ]
    : []
  return [
    ...modelReferences,
    {
      key: 'local-variables',
      trigger: { open: '[[', close: ']]' },
      suggest: (query: string) =>
        variables
          .filter(({ label, id }) =>
            `${label}\n${id}`
              .toLocaleLowerCase()
              .includes(query.toLocaleLowerCase())
          )
          .map(({ id, label }) => ({
            label: label || id,
            insert: `[[${id}]]`,
            detail: `[[${id}]]`
          }))
    }
  ]
})

const { isComposing } = useTextareaView(textareaElement, () => draft.value.text)

watch(
  () => draft.value.text,
  async () => {
    await nextTick()
    rememberSelection()
  },
  { flush: 'post' }
)

function textareaElement(): HTMLTextAreaElement | undefined {
  const element: unknown = editor.value?.$el
  return element instanceof HTMLTextAreaElement ? element : undefined
}

function rememberSelection() {
  const element = textareaElement()
  if (element)
    selection.value = {
      start: element.selectionStart,
      end: element.selectionEnd
    }
}

function updateText(value: string | number | undefined) {
  if (readOnly) return
  draft.value = { ...draft.value, text: String(value ?? '') }
}

async function insert(variableId: string) {
  if (readOnly) return
  const element = textareaElement()
  if (!element) return
  const { start, end } = selection.value
  const value = `[[${variableId}]]`
  updateText(
    draft.value.text.slice(0, start) + value + draft.value.text.slice(end)
  )
  await nextTick()
  element.focus()
  element.setSelectionRange(start + value.length, start + value.length)
  rememberSelection()
}

async function makeVariable() {
  if (readOnly || selection.value.start === selection.value.end) return
  const { start, end } = selection.value
  const usedIds = new Set([
    ...draft.value.variables.map((variable) => variable.id),
    ...referencedIds.value
  ])
  let number = 1
  while (usedIds.has(`variable_${number}`)) number++
  const variableId = `variable_${number}`
  const token = `[[${variableId}]]`
  draft.value = {
    ...draft.value,
    text:
      draft.value.text.slice(0, start) + token + draft.value.text.slice(end),
    variables: [
      ...draft.value.variables,
      {
        id: variableId,
        label: t('promptComposition.newVariable'),
        value: draft.value.text.slice(start, end)
      }
    ]
  }
  await nextTick()
  textareaElement()?.setSelectionRange(
    start + token.length,
    start + token.length
  )
  rememberSelection()
  variableEditor.value?.focusVariable(variableId)
}

function removeVariable(variableId: string) {
  if (readOnly || referencedIds.value.includes(variableId)) return
  draft.value = {
    ...draft.value,
    variables: draft.value.variables.filter(({ id }) => id !== variableId)
  }
}

async function createVariable(variableId: string) {
  if (readOnly || draft.value.variables.some(({ id }) => id === variableId))
    return
  draft.value = {
    ...draft.value,
    variables: [
      ...draft.value.variables,
      { id: variableId, label: variableId, value: '' }
    ]
  }
  await nextTick()
  variableEditor.value?.focusVariable(variableId)
}

function setReferenceFormat(value: string | number | undefined) {
  if (readOnly) return
  const rest = omit(draft.value, ['referenceFormat'])
  draft.value = referenceFormat(String(value))
    ? { ...rest, referenceFormat: String(value) }
    : rest
}

function onHistoryKey(event: KeyboardEvent) {
  const action = promptHistoryAction(event, { readOnly })
  if (action === 'redo') emit('redo')
  else if (action === 'undo') emit('undo')
}
</script>

<template>
  <div
    class="@container min-w-0 space-y-4 text-foreground"
    @keydown="onHistoryKey"
  >
    <p :id="`${id}-help`" class="text-sm text-muted-foreground">
      {{ t('promptComposition.insertHelp') }}
    </p>
    <div class="relative">
      <PromptTokenHighlights
        :text="draft.text"
        :tokens
        :scroll-top="scrollTop"
        :class="
          cn(
            promptTextareaClass,
            'absolute inset-0 resize-none scrollbar-gutter-stable border-transparent px-3 py-2'
          )
        "
      />
      <Textarea
        :id="`${id}-prompt`"
        ref="editor"
        :model-value="draft.text"
        :readonly="readOnly"
        :aria-label="t('promptComposition.template')"
        :aria-describedby="`${id}-help`"
        :class="cn(promptTextareaClass, 'relative min-h-40 bg-transparent')"
        @compositionstart="isComposing = true"
        @compositionend="isComposing = false"
        @update:model-value="updateText"
        @select="rememberSelection"
        @keyup="rememberSelection"
        @click="rememberSelection"
        @scroll="scrollTop = ($event.target as HTMLTextAreaElement).scrollTop"
      />
    </div>
    <TextareaAutocomplete
      :element="textareaElement"
      :enabled="!readOnly"
      :providers="completions"
      :teleported
    />
    <div class="flex flex-wrap items-center gap-2">
      <Button
        variant="secondary"
        :disabled="readOnly || selection.start === selection.end"
        @click="makeVariable"
        >{{ t('promptComposition.makeVariable') }}</Button
      >
      <Button
        variant="textonly"
        :disabled="readOnly || !canUndo"
        @click="emit('undo')"
        >{{ t('promptComposition.undo') }}</Button
      >
      <Button
        variant="textonly"
        :disabled="readOnly || !canRedo"
        @click="emit('redo')"
        >{{ t('promptComposition.redo') }}</Button
      >
    </div>
    <PromptReferences
      :tokens
      :variables="draft.variables"
      :format-label="format?.label"
      :read-only="readOnly"
      @activate="variableEditor?.focusVariable($event)"
      @create="createVariable"
    />
    <PromptLocalVariables
      ref="variableEditor"
      :model-value="draft.variables"
      :read-only="readOnly"
      :referenced-ids="referencedIds"
      @update:model-value="draft = { ...draft, variables: $event }"
      @insert="insert"
      @remove="removeVariable"
    />
    <PropertiesAccordionItem
      v-model:collapse="syntaxCollapsed"
      :label="
        format
          ? t('promptComposition.syntaxSelected', { format: format.label })
          : t('promptComposition.syntax')
      "
      class="border-t border-border"
    >
      <div class="space-y-3 px-4">
        <AppSingleSelect
          :model-value="format?.id ?? 'none'"
          :options="formatOptions"
          :disabled="readOnly"
          :accessible-label="t('promptComposition.referenceFormat')"
          class="w-full max-w-72"
          @update:model-value="setReferenceFormat"
        />
        <p class="text-sm text-muted-foreground">
          {{ t('promptComposition.syntaxHelp') }}
        </p>
      </div>
    </PropertiesAccordionItem>
    <PropertiesAccordionItem
      v-model:collapse="previewCollapsed"
      :label="t('promptComposition.preview')"
      class="border-t border-border"
    >
      <PromptSampleOutput :preview class="px-4" />
    </PropertiesAccordionItem>
  </div>
</template>
