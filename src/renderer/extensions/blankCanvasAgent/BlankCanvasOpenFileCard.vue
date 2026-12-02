<template>
  <BlankCanvasActionCard
    icon="icon-[lucide--upload]"
    :title="t('blankCanvasAgent.openFile')"
    :subtitle="t('blankCanvasAgent.openFileHint')"
    :highlighted
    data-testid="blank-canvas-agent-open-file"
    @select="pickFile"
  />
  <input
    ref="inputRef"
    type="file"
    class="hidden"
    :accept="WORKFLOW_ACCEPT_STRING"
    data-testid="blank-canvas-open-file-input"
    @change="onPicked"
  />
</template>

<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { WORKFLOW_ACCEPT_STRING } from '@/platform/workflow/core/types/formats'

import BlankCanvasActionCard from './BlankCanvasActionCard.vue'

const { highlighted = false } = defineProps<{ highlighted?: boolean }>()

const emit = defineEmits<{ open: [file: File] }>()

const { t } = useI18n()
const inputRef = useTemplateRef<HTMLInputElement>('inputRef')

function pickFile(): void {
  inputRef.value?.click()
}

function onPicked(): void {
  const input = inputRef.value
  const file = input?.files?.[0]
  if (file) emit('open', file)
  if (input) input.value = ''
}
</script>
