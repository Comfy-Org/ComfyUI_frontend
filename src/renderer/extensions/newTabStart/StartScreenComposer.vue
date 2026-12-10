<template>
  <div
    class="relative group-data-dragging-files/screen:pointer-events-auto"
    data-testid="new-tab-start-composer"
    @keydown="exitOnEscape"
    @dragenter="onDragEnter"
    @dragleave="onDragLeave"
    @dragover="onDragOver"
    @drop="onDrop"
  >
    <Composer
      ref="composerRef"
      :framed="false"
      :input-class="
        hasContent ? COMPOSER_TEXT_INSET_FILLED : COMPOSER_TEXT_INSET
      "
      can-attach
      has-workflow-target
      :available-workflows="references.availableWorkflows.value"
      :select-workflow-reference="references.selectWorkflowReference"
      @request-workflow-references="references.requestWorkflowReferences"
      @manage-skills="emit('manageSkills')"
      @send="onSend"
      @attach="fileInputRef?.click()"
      @attach-files="attachment.addFiles"
      @remove-attachment="attachment.cancelUpload"
    />
    <div
      v-if="fileDragActive"
      role="status"
      data-testid="new-tab-start-composer-drop-hint"
      class="pointer-events-none absolute inset-1 z-20 flex items-center justify-center gap-2 rounded-md border-2 border-dashed border-muted-foreground bg-secondary/95 px-4 text-sm text-foreground"
    >
      <i
        aria-hidden="true"
        class="icon-[lucide--upload] text-muted-foreground"
      />
      <span>{{ t('agent.dragAndDropAssets') }}</span>
    </div>
    <input
      ref="fileInputRef"
      type="file"
      class="hidden"
      :accept="AGENT_ATTACH_ACCEPT"
      multiple
      data-testid="new-tab-start-composer-file-input"
      @change="onFilesPicked"
    />
  </div>
</template>

<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { computed, onMounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useTelemetry } from '@comfyorg/telemetry'
import Composer from '@/workbench/extensions/agent/components/agent/Composer.vue'
import { useAgentAttachmentUploads } from '@/workbench/extensions/agent/composables/agent/useAgentAttachmentUploads'
import type { AgentPromptDraft } from '@/workbench/extensions/agent/types/agentPromptDraft'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { WorkflowReference } from '@/workbench/extensions/agent/types/workflowReference'
import {
  AGENT_ATTACH_ACCEPT,
  isFileDrag
} from '@/workbench/extensions/agent/utils/attachableFiles'

import { isPlainEscape } from './startScreenEscape'
import {
  COMPOSER_TEXT_INSET,
  COMPOSER_TEXT_INSET_FILLED
} from './startScreenStyles'
import { useStartScreenWorkflowReferences } from './useStartScreenWorkflowReferences'

const { uploadScope, draftKey } = defineProps<{
  uploadScope: string
  draftKey: string
}>()
const emit = defineEmits<{
  send: [draft: AgentPromptDraft]
  exit: []
  manageSkills: []
}>()

const { t } = useI18n()
const references = useStartScreenWorkflowReferences(() => draftKey)

const composerRef = useTemplateRef<{
  focus: () => void
  hasContent: boolean
}>('composerRef')
/** Once the draft has anything in it, the leading icon and its inset go away. */
const hasContent = computed(() => composerRef.value?.hasContent ?? false)
const fileInputRef = useTemplateRef<HTMLInputElement>('fileInputRef')
const { attachment } = useAgentAttachmentUploads({
  draftScope: () => uploadScope
})

let fileDragDepth = 0
const fileDragActive = ref(false)

function clearFileDrag(): void {
  fileDragDepth = 0
  fileDragActive.value = false
}

useEventListener(window, 'dragend', clearFileDrag, { capture: true })
useEventListener(window, 'drop', clearFileDrag, { capture: true })
useEventListener(
  window,
  'dragleave',
  (event: DragEvent) => {
    if (!event.relatedTarget) clearFileDrag()
  },
  { capture: true }
)

function onDragEnter(event: DragEvent): void {
  if (!isFileDrag(event)) return
  fileDragDepth += 1
  fileDragActive.value = true
}

function onDragLeave(): void {
  if (fileDragDepth === 0) return
  fileDragDepth -= 1
  if (fileDragDepth === 0) fileDragActive.value = false
}

function onDragOver(event: DragEvent): void {
  if (isFileDrag(event)) event.preventDefault()
}

async function onDrop(event: DragEvent): Promise<void> {
  clearFileDrag()
  const files = Array.from(event.dataTransfer?.files ?? [])
  if (files.length === 0) return
  event.preventDefault()
  if (await attachment.addFiles(files))
    useTelemetry()?.trackAgentAttachButtonClicked({ method: 'drag_drop' })
}

function onSend(
  text: string,
  attachments: ComposerAttachment[],
  workflowReferences?: WorkflowReference[]
): void {
  emit('send', { text, attachments, workflowReferences })
}

async function onFilesPicked(): Promise<void> {
  const input = fileInputRef.value
  if (!input?.files?.length) return
  await attachment.addFiles([...input.files])
  input.value = ''
}

function exitOnEscape(event: KeyboardEvent): void {
  if (!isPlainEscape(event) || event.defaultPrevented) return
  event.preventDefault()
  emit('exit')
}

function focus(): void {
  composerRef.value?.focus()
}

onMounted(focus)
defineExpose({ focus, hasContent })
</script>
