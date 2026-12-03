<template>
  <div
    :class="
      cn(
        'flex w-full flex-wrap items-center justify-center gap-2',
        START_SCREEN_COLUMN
      )
    "
    data-testid="blank-canvas-agent-chips"
  >
    <Button
      variant="secondary"
      size="md"
      :tooltip="t('blankCanvasAgent.templatesRowHint')"
      data-testid="blank-canvas-chip-templates"
      @click="emit('templates')"
    >
      <i class="icon-[lucide--layout-template]" />
      {{ t('blankCanvasAgent.templates') }}
    </Button>
    <BlankCanvasOpenFile
      as="chip"
      chip-size="md"
      @open="emit('openFile', $event)"
    />
    <Button
      variant="secondary"
      size="md"
      :tooltip="t('blankCanvasAgent.doubleClickHint')"
      data-testid="blank-canvas-chip-add-node"
      @click="emit('addNode')"
    >
      <i class="icon-[comfy--node]" />
      {{ t('blankCanvasAgent.addNode') }}
    </Button>
    <Button
      v-if="showAsk"
      :variant="composing ? 'inverted' : 'secondary'"
      size="md"
      :aria-pressed="composing"
      :tooltip="t('blankCanvasAgent.askAgentRowHint')"
      data-testid="blank-canvas-chip-ask"
      @click="emit('ask')"
    >
      <i
        :class="
          composing ? 'icon-[comfy--astroid-filled]' : 'icon-[lucide--astroid]'
        "
      />
      {{ t('blankCanvasAgent.askAgentChip') }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import { cn } from '@comfyorg/tailwind-utils'

import BlankCanvasOpenFile from './BlankCanvasOpenFile.vue'
import { START_SCREEN_COLUMN } from './startScreenColumn'

const { composing = false, showAsk = true } = defineProps<{
  composing?: boolean
  /** False while the agent panel is open, so there is one agent composer. */
  showAsk?: boolean
}>()

const emit = defineEmits<{
  ask: []
  templates: []
  addNode: []
  openFile: [file: File]
}>()

const { t } = useI18n()
</script>
