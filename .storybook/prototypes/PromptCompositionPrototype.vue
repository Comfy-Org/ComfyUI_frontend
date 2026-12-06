<script setup lang="ts">
import { useRefHistory } from '@vueuse/core'
import { computed, ref, useId } from 'vue'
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
import Textarea from '@comfyorg/design-system/textarea/Textarea'

import PromptCompositionEditor from '../../src/components/promptComposition/PromptCompositionEditor.vue'
import type { PromptVariableSample } from '../../src/components/promptComposition/promptComposition'
import { previewPromptSamples } from '../../src/components/promptComposition/promptComposition'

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
const open = ref(false)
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
      :readonly="readOnly || draft.variables.length > 0"
      class="min-h-36 leading-7"
      @update:model-value="draft = { ...draft, text: String($event) }"
    />
    <p class="text-xs text-muted-foreground">
      {{ t('promptComposition.disclaimer') }}
    </p>
  </section>
  <Dialog v-model:open="open">
    <DialogPortal>
      <DialogOverlay />
      <DialogContent size="lg" class="max-h-[90dvh] overflow-auto">
        <DialogHeader>
          <DialogTitle>{{ t('promptComposition.title') }}</DialogTitle>
          <DialogClose :aria-label="t('promptComposition.close')" />
        </DialogHeader>
        <DialogDescription class="sr-only">{{
          t('promptComposition.insertHelp')
        }}</DialogDescription>
        <PromptCompositionEditor
          v-model="draft"
          :read-only="readOnly"
          :can-undo="canUndo"
          :can-redo="canRedo"
          class="p-5"
          @undo="undo"
          @redo="redo"
        />
      </DialogContent>
    </DialogPortal>
  </Dialog>
</template>
