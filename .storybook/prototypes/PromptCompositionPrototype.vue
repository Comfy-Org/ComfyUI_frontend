<script setup lang="ts">
import { useRefHistory } from '@vueuse/core'
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Textarea from '@comfyorg/design-system/textarea/Textarea'

import PromptCompositionDialog from '../../src/components/promptComposition/PromptCompositionDialog.vue'
import PromptCompositionEditor from '../../src/components/promptComposition/PromptCompositionEditor.vue'
import type {
  PromptCompositionDocument,
  PromptVariableSample
} from '../../src/components/promptComposition/promptComposition'
import {
  localVariableIds,
  previewPromptSamples
} from '../../src/components/promptComposition/promptComposition'

const {
  initialText,
  initialVariables,
  initialReferenceFormat,
  readOnly = false
} = defineProps<{
  initialText: string
  initialVariables: PromptVariableSample[]
  initialReferenceFormat?: string
  readOnly?: boolean
}>()
const { t } = useI18n()
const id = useId()
const open = ref(false)
const draft = ref<PromptCompositionDocument>({
  text: initialText,
  variables: initialVariables.map((variable) => ({ ...variable })),
  ...(initialReferenceFormat && { referenceFormat: initialReferenceFormat })
})
const { undo, redo, canUndo, canRedo } = useRefHistory(draft, {
  deep: true,
  capacity: 50
})
const preview = computed(() =>
  previewPromptSamples(draft.value.text, draft.value.variables)
)
</script>

<template>
  <section
    class="mx-auto max-w-xl space-y-3 rounded-xl border border-border bg-background p-5 text-foreground"
  >
    <div class="flex items-center justify-between gap-3">
      <label :for="`${id}-compact`" class="font-medium">{{
        t('promptComposition.template')
      }}</label>
      <Button variant="secondary" @click="open = true"
        ><i class="icon-[lucide--expand]" aria-hidden="true" />{{
          t('promptComposition.expand')
        }}</Button
      >
    </div>
    <Textarea
      :id="`${id}-compact`"
      :model-value="preview.status === 'ready' ? preview.text : draft.text"
      :readonly="readOnly || localVariableIds(draft.text).length > 0"
      class="min-h-36 leading-7"
      @update:model-value="draft = { ...draft, text: String($event) }"
    />
    <p class="text-xs text-muted-foreground">
      {{ t('promptComposition.disclaimer') }}
    </p>
  </section>
  <PromptCompositionDialog v-model:open="open">
    <PromptCompositionEditor
      v-model="draft"
      :read-only="readOnly"
      :can-undo="canUndo"
      :can-redo="canRedo"
      class="p-5"
      @undo="undo"
      @redo="redo"
    />
  </PromptCompositionDialog>
</template>
