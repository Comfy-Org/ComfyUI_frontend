<template>
  <Button
    v-if="as === 'chip'"
    :variant="chipVariant"
    :size="chipSize"
    :class="chipClass"
    data-testid="blank-canvas-agent-open-file"
    @click="pickFile"
  >
    <i class="icon-[lucide--folder-open]" />
    {{ t('blankCanvasAgent.openFile') }}
  </Button>
  <Button
    v-else-if="as === 'button'"
    variant="muted-textonly"
    size="md"
    class="gap-1.5"
    data-testid="blank-canvas-agent-open-file"
    @click="pickFile"
  >
    <i class="icon-[lucide--folder-open] size-3.5" />
    {{ t('blankCanvasAgent.openFile') }}
  </Button>
  <BlankCanvasResultRow
    v-else-if="as === 'row'"
    data-testid="blank-canvas-agent-open-file"
    @select="pickFile"
  >
    <template #leading>
      <i class="icon-[lucide--folder-open]" />
    </template>
    <template #title>{{ t('blankCanvasAgent.openFile') }}</template>
    <template #subtitle>{{ t('blankCanvasAgent.openFileRowHint') }}</template>
  </BlankCanvasResultRow>
  <BlankCanvasActionCard
    v-else
    icon="icon-[lucide--folder-open]"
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

import Button from '@comfyorg/design-system/button/Button'
import { WORKFLOW_ACCEPT_STRING } from '@/platform/workflow/core/types/formats'

import BlankCanvasActionCard from './BlankCanvasActionCard.vue'
import BlankCanvasResultRow from './BlankCanvasResultRow.vue'

const {
  as = 'card',
  highlighted = false,
  chipSize = 'md',
  chipVariant = 'secondary',
  chipClass
} = defineProps<{
  as?: 'card' | 'button' | 'chip' | 'row'
  highlighted?: boolean
  chipSize?: 'md' | 'sm'
  chipVariant?: 'secondary' | 'muted-textonly'
  chipClass?: string
}>()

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
