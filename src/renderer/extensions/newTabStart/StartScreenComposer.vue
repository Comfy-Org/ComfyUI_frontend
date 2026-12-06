<template>
  <div data-testid="new-tab-start-composer" @keydown="exitOnEscape">
    <Composer
      ref="composerRef"
      :framed="false"
      :input-class="COMPOSER_TEXT_INSET"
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
import { onMounted, useTemplateRef } from 'vue'

import Composer from '@/workbench/extensions/agent/components/agent/Composer.vue'
import { useAgentAttachmentUploads } from '@/workbench/extensions/agent/composables/agent/useAgentAttachmentUploads'
import type { AgentPromptDraft } from '@/workbench/extensions/agent/types/agentPromptDraft'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { WorkflowReference } from '@/workbench/extensions/agent/types/workflowReference'
import { AGENT_ATTACH_ACCEPT } from '@/workbench/extensions/agent/utils/attachableFiles'

import { isPlainEscape } from './startScreenEscape'
import { useStartScreenWorkflowReferences } from './useStartScreenWorkflowReferences'
import { COMPOSER_TEXT_INSET } from './startScreenStyles'

const { uploadScope, draftKey } = defineProps<{
  uploadScope: string
  draftKey: string
}>()
const emit = defineEmits<{
  send: [draft: AgentPromptDraft]
  exit: []
  manageSkills: []
}>()

const references = useStartScreenWorkflowReferences(() => draftKey)

const composerRef = useTemplateRef<{ focus: () => void }>('composerRef')
const fileInputRef = useTemplateRef<HTMLInputElement>('fileInputRef')
const { attachment } = useAgentAttachmentUploads({
  draftScope: () => uploadScope
})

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
defineExpose({ focus })
</script>
