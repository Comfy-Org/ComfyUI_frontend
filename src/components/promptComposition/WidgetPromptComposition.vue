<script setup lang="ts">
import { createReusableTemplate } from '@vueuse/core'
import { computed, nextTick, ref } from 'vue'

import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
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

import { useWidgetValueHistory } from '@/composables/useWidgetValueHistory'
import { widgetHistoryScope } from '@/composables/widgetHistoryScope'
import { widgetOptions } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'

import PromptCompositionEditor from './PromptCompositionEditor.vue'
import { parsePromptComposition } from './promptComposition'
import type { PromptCompositionDocument } from './promptComposition'

const { widgetId, nodeId } = defineProps<{
  widgetId: WidgetId
  nodeId?: NodeId
}>()
const modelValue = defineModel<string>({ required: true })
const [DefineRecovery, ReuseRecovery] = createReusableTemplate()
const open = ref(false)
const draft = computed(() => parsePromptComposition(modelValue.value))
const readOnly = computed(
  () =>
    !!(widgetOptions(widgetId).disabled || widgetOptions(widgetId).read_only)
)
const { canUndo, canRedo, undo, redo, commit } = useWidgetValueHistory({
  scope: () => (readOnly.value ? null : widgetHistoryScope(widgetId, nodeId)),
  read: () => modelValue.value,
  apply: (value) => {
    if (typeof value === 'string') modelValue.value = value
  }
})

function updateRaw(value: string | number | undefined) {
  if (readOnly.value) return
  modelValue.value = String(value ?? '')
  void nextTick(() => commit())
}

function updateDocument(value: PromptCompositionDocument) {
  updateRaw(JSON.stringify(value))
}

function onRecoveryHistoryKey(event: KeyboardEvent) {
  if (
    readOnly.value ||
    event.isComposing ||
    !(event.ctrlKey || event.metaKey) ||
    event.key.toLowerCase() !== 'z'
  )
    return
  event.preventDefault()
  event.stopPropagation()
  if (event.shiftKey) redo()
  else undo()
}
</script>

<template>
  <div
    class="flex min-h-0 flex-col gap-3 overflow-auto p-2"
    data-capture-wheel="true"
    @pointerdown.stop
    @pointermove.stop
    @pointerup.stop
    @keydown="$event.key !== 'Escape' && $event.stopPropagation()"
  >
    <DefineRecovery>
      <div class="space-y-3">
        <p role="alert" class="text-destructive">
          {{ $t('promptComposition.invalidDocument') }}
        </p>
        <Textarea
          :model-value="modelValue"
          :readonly="readOnly"
          :aria-label="$t('promptComposition.document')"
          @update:model-value="updateRaw"
          @keydown="onRecoveryHistoryKey"
        />
        <div class="flex gap-2">
          <Button
            variant="textonly"
            :disabled="readOnly || !canUndo"
            @click="undo"
          >
            {{ $t('promptComposition.undo') }}
          </Button>
          <Button
            variant="textonly"
            :disabled="readOnly || !canRedo"
            @click="redo"
          >
            {{ $t('promptComposition.redo') }}
          </Button>
        </div>
      </div>
    </DefineRecovery>
    <Button
      v-if="draft"
      variant="secondary"
      class="shrink-0 self-end"
      @click="open = true"
      >{{ $t('promptComposition.expand') }}</Button
    >
    <PromptCompositionEditor
      v-if="draft"
      class="shrink-0"
      :model-value="draft"
      :read-only="readOnly"
      :can-undo
      :can-redo
      @update:model-value="updateDocument"
      @undo="undo"
      @redo="redo"
    />
    <ReuseRecovery v-else />
    <Dialog v-model:open="open">
      <DialogPortal>
        <DialogOverlay />
        <DialogContent
          size="lg"
          class="max-h-[90dvh] overflow-auto"
          @keydown="$event.key !== 'Escape' && $event.stopPropagation()"
        >
          <DialogHeader
            ><DialogTitle>{{ $t('promptComposition.title') }}</DialogTitle
            ><DialogClose :aria-label="$t('promptComposition.close')"
          /></DialogHeader>
          <DialogDescription class="sr-only">{{
            $t('promptComposition.insertHelp')
          }}</DialogDescription>
          <PromptCompositionEditor
            v-if="draft"
            :model-value="draft"
            :read-only="readOnly"
            :can-undo
            :can-redo
            class="p-5"
            @update:model-value="updateDocument"
            @undo="undo"
            @redo="redo"
          />
          <ReuseRecovery v-else class="p-5" />
        </DialogContent>
      </DialogPortal>
    </Dialog>
  </div>
</template>
