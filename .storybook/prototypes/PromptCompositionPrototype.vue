<script setup lang="ts">
import { useRefHistory } from '@vueuse/core'
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import SingleSelect from '@comfyorg/design-system/single-select/SingleSelect'
import Textarea from '@comfyorg/design-system/textarea/Textarea'

import PromptSampleOutput from './PromptSampleOutput.vue'
import type { PromptVariableSample } from './promptComposition'
import { previewPromptSamples } from './promptComposition'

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
const draft = ref({
  text: initialText,
  variables: initialVariables.map((variable) => ({
    ...variable,
    values: [...variable.values]
  }))
})
const { undo, redo, canUndo, canRedo } = useRefHistory(draft, {
  deep: true,
  capacity: 50
})
const preview = computed(() =>
  previewPromptSamples(draft.value.text, draft.value.variables)
)
const profile = ref('plain')
const profiles = computed(() => [
  { value: 'plain', name: t('promptComposition.plain') },
  { value: 'picture', name: t('promptComposition.pictureProfile') },
  { value: 'api', name: t('promptComposition.apiProfile') }
])
const reference = computed(() =>
  profile.value === 'api' ? '@Image1' : '<Picture 1>'
)

async function insert(value: string) {
  if (readOnly) return
  const element: unknown = editor.value?.$el
  if (!(element instanceof HTMLTextAreaElement)) return
  const start = element.selectionStart
  draft.value.text =
    draft.value.text.slice(0, start) +
    value +
    draft.value.text.slice(element.selectionEnd)
  await nextTick()
  element.focus()
  element.setSelectionRange(start + value.length, start + value.length)
}

function updateValues(
  variable: PromptVariableSample,
  value: string | number | undefined
) {
  variable.values = String(value ?? '').split('\n')
}

function toggleSample(variable: PromptVariableSample) {
  variable.values = variable.values.length
    ? []
    : [
        ...(initialVariables.find((sample) => sample.id === variable.id)
          ?.values ?? [])
      ]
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
    class="mx-auto max-w-5xl rounded-xl border border-border bg-background text-foreground"
    @keydown="onHistoryKey"
  >
    <header
      class="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4"
    >
      <div>
        <h1 class="text-lg font-semibold">
          {{ t('promptComposition.title') }}
        </h1>
        <p class="mt-1 text-sm text-muted-foreground">
          {{ t('promptComposition.subtitle') }}
        </p>
      </div>
      <div class="flex gap-2">
        <Button
          variant="secondary"
          :disabled="readOnly || !canUndo"
          @click="undo()"
          >{{ t('promptComposition.undo') }}</Button
        >
        <Button
          variant="secondary"
          :disabled="readOnly || !canRedo"
          @click="redo()"
          >{{ t('promptComposition.redo') }}</Button
        >
      </div>
    </header>
    <p
      class="border-b border-border bg-secondary px-6 py-3 text-sm text-muted-foreground"
    >
      {{ t('promptComposition.disclaimer') }}
    </p>
    <div class="grid md:grid-cols-5">
      <div class="flex flex-col gap-4 p-6 md:col-span-3">
        <label :for="`${id}-prompt`" class="font-medium">{{
          t('promptComposition.template')
        }}</label>
        <Textarea
          :id="`${id}-prompt`"
          ref="editor"
          v-model="draft.text"
          :readonly="readOnly"
          :aria-describedby="`${id}-help`"
          class="min-h-56 resize-y leading-7"
        />
        <div class="flex flex-wrap gap-2">
          <Button
            v-for="variable in draft.variables"
            :key="variable.id"
            variant="secondary"
            :disabled="readOnly"
            @click="insert(`[[${variable.id}]]`)"
          >
            <i class="icon-[lucide--plus]" aria-hidden="true" />
            {{ variable.label }}
          </Button>
        </div>
        <p :id="`${id}-help`" class="text-sm text-muted-foreground">
          {{ t('promptComposition.insertHelp') }}
        </p>
        <div class="mt-auto space-y-3 border-t border-border pt-4">
          <label :for="`${id}-profile`" class="text-sm font-medium">{{
            t('promptComposition.syntax')
          }}</label>
          <SingleSelect
            :id="`${id}-profile`"
            v-model="profile"
            :options="profiles"
            :accessible-label="t('promptComposition.syntax')"
            :disabled="readOnly"
          />
          <Button
            v-if="profile !== 'plain'"
            variant="secondary"
            :disabled="readOnly"
            @click="insert(reference)"
            >{{
              t(
                'promptComposition.insertReference',
                { reference },
                { escapeParameter: false }
              )
            }}</Button
          >
          <p class="text-sm text-muted-foreground">
            {{ t('promptComposition.syntaxHelp') }}
          </p>
        </div>
      </div>
      <aside
        class="space-y-5 border-t border-border p-6 md:col-span-2 md:border-t-0 md:border-l"
        :aria-label="t('promptComposition.variables')"
      >
        <h2 class="font-medium">{{ t('promptComposition.variables') }}</h2>
        <div
          v-for="variable in draft.variables"
          :key="variable.id"
          class="space-y-2"
        >
          <div class="flex items-center justify-between gap-2 text-sm">
            <label :for="`${id}-${variable.id}-label`">{{
              t('promptComposition.variableLabel')
            }}</label>
            <span class="text-muted-foreground">{{
              t(`promptComposition.${variable.source}`)
            }}</span>
          </div>
          <Input
            :id="`${id}-${variable.id}-label`"
            v-model="variable.label"
            :readonly="readOnly"
          />
          <p class="text-xs text-muted-foreground">
            {{
              t(
                'promptComposition.identity',
                { token: `[[${variable.id}]]` },
                { escapeParameter: false }
              )
            }}
          </p>
          <Textarea
            :model-value="variable.values.join('\n')"
            :aria-label="
              t(
                'promptComposition.values',
                { name: variable.label },
                { escapeParameter: false }
              )
            "
            :readonly="readOnly || variable.source === 'graph'"
            class="min-h-24"
            @update:model-value="updateValues(variable, $event)"
          />
          <div class="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              :disabled="readOnly"
              :aria-pressed="variable.mode === 'cycle'"
              :aria-label="
                t(
                  'promptComposition.cycleFor',
                  { name: variable.label },
                  { escapeParameter: false }
                )
              "
              @click="
                variable.mode = variable.mode === 'hold' ? 'cycle' : 'hold'
              "
            >
              {{ t(`promptComposition.${variable.mode}`) }}
            </Button>
            <Button
              v-if="variable.source === 'graph'"
              variant="textonly"
              :disabled="readOnly"
              @click="toggleSample(variable)"
              >{{
                variable.values.length
                  ? t('promptComposition.disconnect')
                  : t('promptComposition.restore')
              }}</Button
            >
          </div>
          <p
            v-if="variable.source === 'snapshot'"
            class="text-xs text-muted-foreground"
          >
            {{ t('promptComposition.snapshotHelp') }}
          </p>
        </div>
      </aside>
    </div>
    <PromptSampleOutput :preview />
  </section>
</template>
