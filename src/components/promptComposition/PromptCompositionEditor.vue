<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import PropertiesAccordionItem from '@comfyorg/design-system/accordion/PropertiesAccordionItem'
import Button from '@comfyorg/design-system/button/Button'
import Checkbox from '@comfyorg/design-system/checkbox/Checkbox'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import { cn } from '@comfyorg/tailwind-utils'

import { useTextareaView } from '@/composables/useTextareaView'
import TextareaAutocomplete from '@/renderer/extensions/textEditor/components/TextareaAutocomplete.vue'

import PromptLocalVariables from './PromptLocalVariables.vue'
import PromptReferences from './PromptReferences.vue'
import PromptSampleOutput from './PromptSampleOutput.vue'
import type { PromptCompositionDocument } from './promptComposition'
import { previewPromptSamples, promptReferences } from './promptComposition'
import { promptHistoryAction, promptTextareaClass } from './promptEditorUi'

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
const mediaSyntax = ref(false)
const syntaxCollapsed = ref(true)
const previewCollapsed = ref(true)
const selection = ref({ start: 0, end: 0 })
const preview = computed(() =>
  previewPromptSamples(draft.value.text, draft.value.variables)
)
const referencedIds = computed(() =>
  promptReferences(draft.value.text).map((reference) => reference.variableId)
)
const completions = computed(() => {
  const variables = draft.value.variables
  return [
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
    ...promptReferences(draft.value.text).map(
      (reference) => reference.variableId
    )
  ])
  let number = 1
  while (usedIds.has(`variable_${number}`)) number++
  const variableId = `variable_${number}`
  const token = `[[${variableId}]]`
  draft.value = {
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
    <Textarea
      :id="`${id}-prompt`"
      ref="editor"
      :model-value="draft.text"
      :readonly="readOnly"
      :aria-label="t('promptComposition.template')"
      :aria-describedby="`${id}-help`"
      :class="cn(promptTextareaClass, 'min-h-40')"
      @compositionstart="isComposing = true"
      @compositionend="isComposing = false"
      @update:model-value="updateText"
      @select="rememberSelection"
      @keyup="rememberSelection"
      @click="rememberSelection"
    />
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
      :text="draft.text"
      :variables="draft.variables"
      :media-syntax="mediaSyntax"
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
      :label="t('promptComposition.syntax')"
      class="border-t border-border"
    >
      <div class="space-y-3 px-4">
        <label :for="`${id}-syntax`" class="flex items-center gap-2 text-sm"
          ><Checkbox :id="`${id}-syntax`" v-model="mediaSyntax" />{{
            t('promptComposition.mediaSyntax')
          }}</label
        >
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
