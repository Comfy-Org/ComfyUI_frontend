<template>
  <div
    :class="
      cn(
        // The row spans the column; only the chips take the pointer, so a
        // double-click beside them reaches the canvas.
        'pointer-events-none flex w-full flex-wrap items-center justify-center gap-2 *:pointer-events-auto',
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
  openFile: [file: File]
}>()

const { t } = useI18n()
</script>
