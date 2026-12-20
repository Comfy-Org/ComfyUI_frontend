<script setup lang="ts">
import { omit } from 'es-toolkit'
import {
  computed,
  nextTick,
  onMounted,
  ref,
  useId,
  useTemplateRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import { cn } from '@comfyorg/tailwind-utils'

import AppSingleSelect from '@/components/common/AppSingleSelect.vue'
import type { TextCompletionContext } from '@/platform/extensions/widgetAugmentation'
import { useTextareaView } from '@/composables/useTextareaView'
import TextareaAutocomplete from '@/renderer/extensions/textEditor/components/TextareaAutocomplete.vue'
import { useDialogService } from '@/services/dialogService'

import PromptLocalVariables from './PromptLocalVariables.vue'
import PromptReferences from './PromptReferences.vue'
import PromptSampleOutput from './PromptSampleOutput.vue'
import PromptTokenHighlights from './PromptTokenHighlights.vue'
import type {
  PromptCompositionDocument,
  PromptLibraryEntry,
  WiredInput,
} from './promptComposition'
import {
  adoptLibraryEntry,
  libraryName,
  localVariableIds,
  previewPromptSamples,
} from './promptComposition'
import { usePromptLibraryStore } from './promptLibraryStore'
import type { PromptTokenKind } from './promptReferenceFormats'
import {
  promptHistoryAction,
  promptTextareaClass,
  promptTokenColor,
  promptTokenNote,
  savedVariableColor,
} from './promptEditorUi'
import {
  promptReferenceFormats,
  promptTokens,
  dialogueLanguageSuggestions,
  openDialogueTags,
  referenceFormat,
  referenceSuggestions,
  sectionSuggestions,
} from './promptReferenceFormats'

const draft = defineModel<PromptCompositionDocument>({
  required: true,
})
const {
  readOnly = false,
  teleported = false,
  wiredInputs = [],
} = defineProps<{
  readOnly?: boolean
  teleported?: boolean
  wiredInputs?: readonly WiredInput[]
}>()
const emit = defineEmits<{ undo: []; redo: [] }>()
const { t } = useI18n()
const id = useId()
const editor = useTemplateRef('editor')
const variableEditor = useTemplateRef('variableEditor')
const field = useTemplateRef('field')
const highlights = useTemplateRef('highlights')
const hoveredToken = ref<{
  from: number
  note: string
  box: { left: string; top: string; width: string; height: string }
}>()
const scrollTop = ref(0)
const previewOpen = ref(false)
const selectedId = ref<string>()
const selection = ref({ start: 0, end: 0 })
const preview = computed(() =>
  previewPromptSamples(draft.value.text, draft.value.variables, wiredInputs),
)
const referencedIds = computed(() => localVariableIds(draft.value.text))
const libraryStore = usePromptLibraryStore()
const savedIds = computed(
  () =>
    new Set(
      draft.value.variables.flatMap(({ id, library }) => (library ? [id] : [])),
    ),
)
onMounted(() => {
  if (!readOnly) void libraryStore.load()
})
const format = computed(() => referenceFormat(draft.value.referenceFormat))
const tokens = computed(() =>
  promptTokens(
    draft.value.text,
    new Set([
      ...wiredInputs.map(({ id }) => id),
      ...draft.value.variables.map(({ id }) => id),
    ]),
    format.value?.id,
  ),
)
const formatOptions = computed(() => [
  { name: t('promptComposition.noFormat'), value: 'none' },
  ...promptReferenceFormats.map(({ id, label }) => ({
    name: label,
    value: id,
  })),
])
function withKindDetail<T extends { kind: PromptTokenKind }>({
  kind,
  ...suggestion
}: T) {
  return {
    ...suggestion,
    detail: t(`promptComposition.tokenKind.${kind}`),
    color: promptTokenColor({ kind }, savedIds.value),
  }
}

const completions = computed(() => {
  const variables = draft.value.variables
  const formatId = format.value?.id
  const modelReferences = formatId
    ? [
        {
          key: 'model-references',
          trigger: { open: '<', close: '>' },
          suggest: (query: string, context: TextCompletionContext) =>
            referenceSuggestions(formatId, query, {
              openTags: openDialogueTags(context.value, context.caret),
            }).map(withKindDetail),
        },
        {
          key: 'dialogue-languages',
          trigger: { open: '[', close: ']' },
          suggest: (query: string, context: TextCompletionContext) =>
            dialogueLanguageSuggestions(formatId, query, context).map(
              withKindDetail,
            ),
        },
        {
          key: 'section-headings',
          suggest: (_query: string, context: TextCompletionContext) =>
            sectionSuggestions(formatId, context.value, context.caret).map(
              withKindDetail,
            ),
        },
      ]
    : []
  return [
    ...modelReferences,
    {
      key: 'saved-variables',
      trigger: { open: '@' },
      suggest: (query: string) =>
        libraryStore.entries
          .filter(({ name }) =>
            name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
          )
          .map((entry) => ({
            label: entry.name,
            insert: `[[${adoptLibraryEntry(draft.value, entry).variableId}]]`,
            detail: t('promptComposition.library.kind'),
            color: savedVariableColor,
            onAccept: () => adoptAfterInsert(entry),
          })),
    },
    {
      key: 'local-variables',
      trigger: { open: '[[', close: ']]' },
      atomic: true,
      suggest: (query: string) =>
        [
          ...wiredInputs.map(({ id, label }) => ({
            id,
            label,
            detail: t('promptComposition.connectedInput'),
          })),
          ...variables.map(({ id, label }) => ({
            id,
            label,
            detail: `[[${id}]]`,
          })),
        ]
          .filter(({ label, id }) =>
            `${label}\n${id}`
              .toLocaleLowerCase()
              .includes(query.toLocaleLowerCase()),
          )
          .map(({ id, label, detail }) => ({
            label: label || id,
            insert: `[[${id}]]`,
            detail,
            color: promptTokenColor(
              { kind: 'variable', variableId: id },
              savedIds.value,
            ),
          })),
    },
  ]
})

const { isComposing } = useTextareaView(textareaElement, () => draft.value.text)

watch(
  () => draft.value.text,
  async () => {
    await nextTick()
    rememberSelection()
  },
  { flush: 'post' },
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
      end: element.selectionEnd,
    }
}

function updateText(value: string | number | undefined) {
  if (readOnly) return
  draft.value = { ...draft.value, text: String(value ?? '') }
}

function replaceSelection(token: string) {
  const element = textareaElement()
  if (!element) return
  const { start, end } = selection.value
  element.setRangeText(token, start, end)
  element.setSelectionRange(start + token.length, start + token.length)
  rememberSelection()
  return element.value
}

function insert(variableId: string) {
  if (readOnly) return
  const text = replaceSelection(`[[${variableId}]]`)
  if (text === undefined) return
  updateText(text)
  textareaElement()?.focus()
}

async function addVariable() {
  if (readOnly) return
  const usedIds = new Set([
    ...draft.value.variables.map((variable) => variable.id),
    ...referencedIds.value,
  ])
  let number = 1
  while (usedIds.has(`variable_${number}`)) number++
  const variableId = `variable_${number}`
  const { start, end } = selection.value
  const value = draft.value.text.slice(start, end)
  const text = replaceSelection(`[[${variableId}]]`)
  if (text === undefined) return
  draft.value = {
    ...draft.value,
    text,
    variables: [
      ...draft.value.variables,
      {
        id: variableId,
        label: t('promptComposition.newVariable', { number }),
        value,
      },
    ],
  }
  await selectVariable(variableId)
}

async function selectVariable(variableId: string) {
  selectedId.value = variableId
  await nextTick()
  variableEditor.value?.focusVariable(variableId)
}

function adoptAfterInsert(entry: PromptLibraryEntry) {
  const text = textareaElement()?.value ?? draft.value.text
  draft.value = adoptLibraryEntry({ ...draft.value, text }, entry).document
}

function adopt(entry: PromptLibraryEntry) {
  if (readOnly) return
  const { document, variableId } = adoptLibraryEntry(draft.value, entry)
  const text = replaceSelection(`[[${variableId}]]`)
  if (text === undefined) return
  draft.value = { ...document, text }
  textareaElement()?.focus()
}

async function saveToLibrary(variableId: string) {
  const variable = draft.value.variables.find(({ id }) => id === variableId)
  if (readOnly || !variable) return
  const name =
    variable.library ?? (libraryName(variable.label) || libraryName(variableId))
  if (!name || !(await libraryStore.save({ name, value: variable.value })))
    return
  draft.value = {
    ...draft.value,
    variables: draft.value.variables.map((current) =>
      current.id === variableId ? { ...current, library: name } : current,
    ),
  }
}

function relinkCopies(from: string, to?: string) {
  draft.value = {
    ...draft.value,
    variables: draft.value.variables.map((variable) => {
      if (variable.library !== from) return variable
      return to ? { ...variable, library: to } : omit(variable, ['library'])
    }),
  }
}

async function renameSaved(from: string) {
  const answer = await useDialogService().prompt({
    title: t('promptComposition.library.renameTitle'),
    message: t('promptComposition.library.renameMessage'),
    defaultValue: from,
  })
  const to = libraryName(answer ?? '')
  if (readOnly || !to || to === from) return
  if (await libraryStore.rename(from, to)) relinkCopies(from, to)
}

async function deleteSaved(name: string) {
  const confirmed = await useDialogService().confirm({
    title: t('promptComposition.library.deleteTitle'),
    message: t('promptComposition.library.deleteMessage'),
    type: 'delete',
    itemList: [name],
  })
  if (readOnly || !confirmed) return
  if (await libraryStore.remove(name)) relinkCopies(name)
}

function removeVariable(variableId: string) {
  if (readOnly || referencedIds.value.includes(variableId)) return
  draft.value = {
    ...draft.value,
    variables: draft.value.variables.filter(({ id }) => id !== variableId),
  }
}

async function createVariable(variableId: string) {
  if (readOnly || draft.value.variables.some(({ id }) => id === variableId))
    return
  draft.value = {
    ...draft.value,
    variables: [
      ...draft.value.variables,
      { id: variableId, label: variableId, value: '' },
    ],
  }
  await selectVariable(variableId)
}

function setReferenceFormat(value: string | number | undefined) {
  if (readOnly) return
  const rest = omit(draft.value, ['referenceFormat'])
  draft.value = referenceFormat(String(value))
    ? { ...rest, referenceFormat: String(value) }
    : rest
}

function wiredInputNote(id: string | undefined) {
  const input = wiredInputs.find((wired) => wired.id === id)
  return input && t('promptComposition.connectedTo', { name: input.label })
}

function hoverToken(event: MouseEvent) {
  const hit = highlights.value?.tokenAt(event.clientX, event.clientY)
  const note =
    hit &&
    (promptTokenNote(hit.token, format.value?.label) ??
      wiredInputNote(hit.token.variableId))
  const origin = field.value?.getBoundingClientRect()
  hoveredToken.value =
    hit && note && origin
      ? {
          from: hit.token.from,
          note,
          box: {
            left: `${hit.rect.left - origin.left}px`,
            top: `${hit.rect.top - origin.top}px`,
            width: `${hit.rect.width}px`,
            height: `${hit.rect.height}px`,
          },
        }
      : undefined
}

function scrollPrompt(event: Event) {
  hoveredToken.value = undefined
  if (event.target instanceof HTMLTextAreaElement)
    scrollTop.value = event.target.scrollTop
}

function onHistoryKey(event: KeyboardEvent) {
  const action = promptHistoryAction(event, { readOnly })
  if (action === 'redo') emit('redo')
  else if (action === 'undo') emit('undo')
}
</script>

<template>
  <div
    class="@container min-w-0 space-y-3 text-foreground"
    @keydown="onHistoryKey"
  >
    <p :id="`${id}-help`" class="sr-only">
      {{ t('promptComposition.insertHelp') }}
    </p>
    <div ref="field" class="relative">
      <PromptTokenHighlights
        ref="highlights"
        :text="draft.text"
        :tokens
        :saved-ids="savedIds"
        :scroll-top="scrollTop"
        :class="
          cn(
            promptTextareaClass,
            'absolute inset-0 resize-none scrollbar-gutter-stable border-transparent px-3 py-2',
            isComposing ? 'text-transparent' : 'text-foreground',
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
        :class="
          cn(
            promptTextareaClass,
            'relative min-h-24 bg-transparent',
            !isComposing && 'text-transparent caret-foreground',
          )
        "
        @compositionstart="isComposing = true"
        @compositionend="isComposing = false"
        @update:model-value="updateText"
        @select="rememberSelection"
        @keyup="rememberSelection"
        @click="rememberSelection"
        @scroll="scrollPrompt"
        @mousemove="hoverToken"
        @mouseleave="hoveredToken = undefined"
      />
      <Tooltip v-if="hoveredToken" :key="hoveredToken.from" open>
        <TooltipTrigger as-child>
          <span
            class="pointer-events-none absolute"
            :style="hoveredToken.box"
          />
        </TooltipTrigger>
        <TooltipContent>{{ hoveredToken.note }}</TooltipContent>
      </Tooltip>
    </div>
    <TextareaAutocomplete
      :element="textareaElement"
      :enabled="!readOnly"
      :providers="completions"
      :teleported
    />
    <PromptReferences
      :tokens
      :variables="draft.variables"
      :wired-inputs
      :format-label="format?.label"
      :read-only="readOnly"
      :library="libraryStore.entries"
      :saved-ids="savedIds"
      :selected-id="selectedId"
      @activate="
        selectedId === $event
          ? (selectedId = undefined)
          : selectVariable($event)
      "
      @create="createVariable"
      @add="addVariable"
      @adopt="adopt"
      @rename="renameSaved"
      @remove="deleteSaved"
    >
      <template #format>
        <AppSingleSelect
          :model-value="format?.id ?? 'none'"
          :options="formatOptions"
          :disabled="readOnly"
          size="md"
          :accessible-label="t('promptComposition.referenceFormat')"
          class="w-40"
          @update:model-value="setReferenceFormat"
        >
          <template #icon>
            <i class="icon-[lucide--at-sign] size-3.5" aria-hidden="true" />
          </template>
        </AppSingleSelect>
      </template>
      <template #actions>
        <Button
          variant="textonly"
          size="md"
          :aria-expanded="previewOpen"
          :aria-controls="`${id}-preview`"
          @click="previewOpen = !previewOpen"
        >
          {{ t('promptComposition.preview') }}
          <i
            :class="
              cn(
                'icon-[lucide--chevron-down] transition-transform',
                previewOpen && 'rotate-180',
              )
            "
            aria-hidden="true"
          />
        </Button>
        <slot name="actions" />
      </template>
    </PromptReferences>
    <PromptLocalVariables
      ref="variableEditor"
      :model-value="draft.variables"
      :read-only="readOnly"
      :referenced-ids="referencedIds"
      :selected-id="selectedId"
      :color="
        promptTokenColor({ kind: 'variable', variableId: selectedId }, savedIds)
      "
      :library="libraryStore.entries"
      @update:model-value="draft = { ...draft, variables: $event }"
      @insert="insert"
      @remove="removeVariable"
      @save="saveToLibrary"
    />
    <PromptSampleOutput v-if="previewOpen" :id="`${id}-preview`" :preview />
  </div>
</template>
