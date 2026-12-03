<template>
  <div
    :class="
      cn(
        'flex w-full flex-wrap items-center justify-center gap-2',
        START_SCREEN_COLUMN
      )
    "
    data-testid="new-tab-start-chips"
  >
    <Button variant="secondary" size="md" @click="emit('templates')">
      <i class="icon-[lucide--layout-template]" />
      {{ t('newTabStart.templates') }}
    </Button>
    <Button variant="secondary" size="md" @click="pickFile">
      <i class="icon-[lucide--folder-open]" />
      {{ t('newTabStart.openFile') }}
    </Button>
    <Button
      variant="secondary"
      size="md"
      :tooltip="t('newTabStart.addNodeHint')"
      @click="emit('addNode')"
    >
      <i class="icon-[comfy--node]" />
      {{ t('newTabStart.addNode') }}
    </Button>
    <Button
      v-if="showAsk"
      :variant="composing ? 'inverted' : 'secondary'"
      size="md"
      :aria-pressed="composing"
      data-testid="new-tab-start-ask-agent"
      @click="emit('ask')"
    >
      <i
        :class="
          composing ? 'icon-[comfy--astroid-filled]' : 'icon-[lucide--astroid]'
        "
      />
      {{ t('newTabStart.askAgent') }}
    </Button>
    <input
      ref="fileInputRef"
      type="file"
      class="hidden"
      :accept="WORKFLOW_ACCEPT_STRING"
      data-testid="new-tab-start-file-input"
      @change="onFilePicked"
    />
  </div>
</template>

<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import Button from '@comfyorg/design-system/button/Button'
import { WORKFLOW_ACCEPT_STRING } from '@/platform/workflow/core/types/formats'

import { START_SCREEN_COLUMN } from './startScreenStyles'

/** The start actions above the search bar. */
const { composing = false, showAsk = true } = defineProps<{
  /** The search bar is the agent composer; Ask agent shows as on. */
  composing?: boolean
  /** False while the agent panel is open, so there is one agent composer. */
  showAsk?: boolean
}>()

const emit = defineEmits<{
  templates: []
  openFile: [file: File]
  addNode: []
  ask: []
}>()

const { t } = useI18n()
const fileInputRef = useTemplateRef<HTMLInputElement>('fileInputRef')

function pickFile(): void {
  fileInputRef.value?.click()
}

function onFilePicked(): void {
  const input = fileInputRef.value
  const file = input?.files?.[0]
  if (file) emit('openFile', file)
  if (input) input.value = ''
}
</script>
