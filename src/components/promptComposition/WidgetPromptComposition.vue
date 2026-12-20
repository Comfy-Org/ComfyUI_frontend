<script setup lang="ts">
import { createReusableTemplate } from '@vueuse/core'
import { computed, nextTick, ref } from 'vue'

import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import Button from '@comfyorg/design-system/button/Button'
import Textarea from '@comfyorg/design-system/textarea/Textarea'

import { useWidgetValueHistory } from '@/composables/useWidgetValueHistory'
import { widgetHistoryScope } from '@/composables/widgetHistoryScope'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { widgetOptions } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { getNodeByState } from '@/utils/graphTraversalUtil'

import PromptCompositionDialog from './PromptCompositionDialog.vue'
import PromptCompositionEditor from './PromptCompositionEditor.vue'
import {
  connectedWiredInputs,
  parsePromptComposition,
} from './promptComposition'
import type { PromptCompositionDocument } from './promptComposition'
import { promptHistoryAction } from './promptEditorUi'

const { widgetId, nodeId } = defineProps<{
  widgetId: WidgetId
  nodeId?: NodeId
}>()
const modelValue = defineModel<string>({ required: true })
const [DefineRecovery, ReuseRecovery] = createReusableTemplate()
const open = ref(false)
const draft = computed(() => parsePromptComposition(modelValue.value))
const canvasStore = useCanvasStore()
const nodeDataStore = useNodeDataStore()
const wiredInputs = computed(() => {
  const root = canvasStore.currentGraph?.rootGraph
  const node =
    root && nodeId !== undefined
      ? nodeDataStore.getNode(root.id, nodeId)
      : undefined
  const live = root && node ? getNodeByState(root, node) : null
  return connectedWiredInputs(node?.inputs ?? []).map(({ id, slot }) => {
    const upstream = live?.getInputNode(slot)
    const title =
      root && upstream
        ? (nodeDataStore.getNode(root.id, upstream.id)?.title ?? upstream.title)
        : undefined
    return { id, label: title || id }
  })
})
const readOnly = computed(
  () =>
    !!(widgetOptions(widgetId).disabled || widgetOptions(widgetId).read_only),
)
const { canUndo, canRedo, undo, redo, commit } = useWidgetValueHistory({
  scope: () => (readOnly.value ? null : widgetHistoryScope(widgetId, nodeId)),
  read: () => modelValue.value,
  apply: (value) => {
    if (typeof value === 'string') modelValue.value = value
  },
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
  const action = promptHistoryAction(event, { readOnly: readOnly.value })
  if (action === 'redo') redo()
  else if (action === 'undo') undo()
}
</script>

<template>
  <div
    class="flex min-h-0 flex-col overflow-auto p-2"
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
    <PromptCompositionEditor
      v-if="draft"
      class="shrink-0"
      teleported
      :model-value="draft"
      :read-only="readOnly"
      :wired-inputs
      @update:model-value="updateDocument"
      @undo="undo"
      @redo="redo"
    >
      <template #actions>
        <Button variant="secondary" size="md" @click="open = true">
          <i class="icon-[lucide--maximize-2] size-3.5" aria-hidden="true" />
          {{ $t('promptComposition.expand') }}
        </Button>
      </template>
    </PromptCompositionEditor>
    <ReuseRecovery v-else />
    <PromptCompositionDialog v-model:open="open">
      <PromptCompositionEditor
        v-if="draft"
        :model-value="draft"
        :read-only="readOnly"
        :wired-inputs
        class="p-5"
        @update:model-value="updateDocument"
        @undo="undo"
        @redo="redo"
      />
      <ReuseRecovery v-else class="p-5" />
    </PromptCompositionDialog>
  </div>
</template>
