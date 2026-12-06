<script setup lang="ts">
import { useRefHistory } from '@vueuse/core'
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Dialog from '@comfyorg/design-system/dialog/Dialog'
import DialogClose from '@comfyorg/design-system/dialog/DialogClose'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogDescription from '@comfyorg/design-system/dialog/DialogDescription'
import DialogHeader from '@comfyorg/design-system/dialog/DialogHeader'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import Input from '@comfyorg/design-system/input/Input'
import Textarea from '@comfyorg/design-system/textarea/Textarea'

import { getSlotColor } from '../../src/constants/slotColors'
import PromptSampleOutput from './PromptSampleOutput.vue'
import type { PromptVariableSample } from './promptComposition'
import { previewPromptSamples, promptReferences } from './promptComposition'

const {
  initialText,
  initialVariables,
  readOnly = false
} = defineProps<{
  initialText: string
  initialVariables: PromptVariableSample[]
  readOnly?: boolean
}>()

const { t } = useI18n()
const id = useId()
const editor = useTemplateRef('editor')
const open = ref(false)
const mediaSyntax = ref(false)
const selection = ref({ start: 0, end: 0 })
const draft = ref({
  text: initialText,
  variables: initialVariables.map((variable) => ({ ...variable }))
})
const { undo, redo, canUndo, canRedo } = useRefHistory(draft, {
  deep: true,
  capacity: 50
})
const preview = computed(() =>
  previewPromptSamples(draft.value.text, draft.value.variables)
)
const references = computed(() =>
  promptReferences(draft.value.text, mediaSyntax.value).map((reference) => ({
    ...reference,
    label:
      draft.value.variables.find(
        (variable) => variable.id === reference.variableId
      )?.label ?? reference.variableId
  }))
)

function referenceStyle(
  type: ReturnType<typeof promptReferences>[number]['type']
) {
  const color = getSlotColor(type, 'var(--muted-foreground)')
  return {
    borderColor: color,
    backgroundColor: `color-mix(in srgb, ${color} 12%, var(--background))`
  }
}

function rememberSelection() {
  const element: unknown = editor.value?.$el
  if (element instanceof HTMLTextAreaElement)
    selection.value = {
      start: element.selectionStart,
      end: element.selectionEnd
    }
}

async function insert(value: string) {
  if (readOnly) return
  const element: unknown = editor.value?.$el
  if (!(element instanceof HTMLTextAreaElement)) return
  const { start, end } = selection.value
  draft.value.text =
    draft.value.text.slice(0, start) + value + draft.value.text.slice(end)
  await nextTick()
  element.focus()
  element.setSelectionRange(start + value.length, start + value.length)
  rememberSelection()
}

async function makeVariable() {
  if (readOnly || selection.value.start === selection.value.end) return
  const { start, end } = selection.value
  let number = 1
  while (
    draft.value.variables.some(
      (variable) => variable.id === `variable_${number}`
    )
  )
    number++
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
  selection.value = { start: start + token.length, end: start + token.length }
  await focusVariable(variableId)
}

async function focusVariable(variableId: string) {
  await nextTick()
  document.getElementById(`${id}-${variableId}-value`)?.focus()
}

function onHistoryKey(event: KeyboardEvent) {
  if (
    readOnly ||
    event.isComposing ||
    !(event.ctrlKey || event.metaKey) ||
    event.key.toLowerCase() !== 'z'
  )
    return
  event.preventDefault()
  if (event.shiftKey) redo()
  else undo()
}
</script>

<template>
  <section
    class="mx-auto max-w-xl space-y-3 rounded-xl border border-border bg-background p-5 text-foreground"
  >
    <div class="flex items-center justify-between gap-3">
      <label :for="`${id}-compact`" class="font-medium">{{
        t('promptComposition.template')
      }}</label>
      <Button variant="secondary" @click="open = true">
        <i class="icon-[lucide--expand]" aria-hidden="true" />{{
          t('promptComposition.expand')
        }}
      </Button>
    </div>
    <Textarea
      :id="`${id}-compact`"
      :model-value="preview.status === 'ready' ? preview.text : draft.text"
      :readonly="readOnly || draft.variables.length > 0"
      class="min-h-36 leading-7"
      @update:model-value="draft.text = String($event)"
    />
    <p class="text-xs text-muted-foreground">
      {{ t('promptComposition.disclaimer') }}
    </p>
  </section>
  <Dialog v-model:open="open">
    <DialogPortal>
      <DialogOverlay />
      <DialogContent
        size="lg"
        class="max-h-[90dvh] overflow-auto"
        @keydown="onHistoryKey"
      >
        <DialogHeader>
          <DialogTitle>{{ t('promptComposition.title') }}</DialogTitle>
          <DialogClose :aria-label="t('promptComposition.close')" />
        </DialogHeader>
        <div class="space-y-4 p-5">
          <DialogDescription>{{
            t('promptComposition.insertHelp')
          }}</DialogDescription>
          <Textarea
            :id="`${id}-prompt`"
            ref="editor"
            v-model="draft.text"
            :readonly="readOnly"
            :aria-label="t('promptComposition.template')"
            class="min-h-56 resize-y leading-7"
            @select="rememberSelection"
            @keyup="rememberSelection"
            @click="rememberSelection"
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
              @click="undo()"
              >{{ t('promptComposition.undo') }}</Button
            >
            <Button
              variant="textonly"
              :disabled="readOnly || !canRedo"
              @click="redo()"
              >{{ t('promptComposition.redo') }}</Button
            >
          </div>
          <div
            v-if="references.length"
            class="flex flex-wrap gap-2"
            :aria-label="t('promptComposition.references')"
          >
            <template v-for="reference in references" :key="reference.token">
              <Button
                v-if="reference.variableId"
                variant="secondary"
                class="border-l-4"
                :style="referenceStyle(reference.type)"
                @click="focusVariable(reference.variableId)"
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
                :style="referenceStyle(reference.type)"
              >
                {{ reference.token }}
                <span class="text-xs text-muted-foreground">{{
                  t(`promptComposition.${reference.type}`)
                }}</span>
              </span>
            </template>
          </div>
          <section
            v-if="draft.variables.length"
            :aria-label="t('promptComposition.variables')"
            class="space-y-4 border-t border-border pt-4"
          >
            <h2 class="font-medium">{{ t('promptComposition.variables') }}</h2>
            <div
              v-for="variable in draft.variables"
              :key="variable.id"
              class="grid gap-3 rounded-lg border-l-4 p-3 sm:grid-cols-3"
              :style="referenceStyle('STRING')"
            >
              <div class="space-y-2">
                <label :for="`${id}-${variable.id}-label`" class="text-sm">{{
                  t('promptComposition.variableLabel')
                }}</label>
                <Input
                  :id="`${id}-${variable.id}-label`"
                  v-model="variable.label"
                  :readonly="readOnly"
                />
                <Button
                  variant="textonly"
                  :disabled="readOnly"
                  @click="insert(`[[${variable.id}]]`)"
                  >{{ t('promptComposition.insertAgain') }}</Button
                >
              </div>
              <div class="space-y-2 sm:col-span-2">
                <label :for="`${id}-${variable.id}-value`" class="text-sm">{{
                  t(
                    'promptComposition.values',
                    { name: variable.label },
                    { escapeParameter: false }
                  )
                }}</label>
                <Textarea
                  :id="`${id}-${variable.id}-value`"
                  v-model="variable.value"
                  :readonly="readOnly"
                  class="min-h-24"
                />
              </div>
            </div>
          </section>
          <details class="border-t border-border pt-3">
            <summary class="cursor-pointer py-2 text-sm">
              {{ t('promptComposition.syntax') }}
            </summary>
            <label class="my-3 flex items-center gap-2 text-sm"
              ><input v-model="mediaSyntax" type="checkbox" />{{
                t('promptComposition.mediaSyntax')
              }}</label
            >
            <p class="text-sm text-muted-foreground">
              {{ t('promptComposition.syntaxHelp') }}
            </p>
          </details>
          <details class="border-t border-border pt-3">
            <summary class="cursor-pointer py-2 text-sm">
              {{ t('promptComposition.preview') }}
            </summary>
            <PromptSampleOutput :preview class="mt-3" />
          </details>
        </div>
      </DialogContent>
    </DialogPortal>
  </Dialog>
</template>
