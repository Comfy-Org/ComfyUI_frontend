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
      :class="chipTextClass"
      data-testid="blank-canvas-chip-templates"
      @click="emit('templates')"
    >
      <i class="icon-[lucide--layout-template]" />
      {{ t('blankCanvasAgent.templates') }}
    </Button>
    <BlankCanvasOpenFile
      as="chip"
      chip-size="md"
      :chip-class="chipTextClass"
      @open="emit('openFile', $event)"
    />
    <Button
      variant="secondary"
      size="md"
      :class="chipTextClass"
      :tooltip="t('blankCanvasAgent.doubleClickHint')"
      data-testid="blank-canvas-chip-blank"
      @click="emit('blank')"
    >
      <i class="icon-[lucide--square-dashed]" />
      {{ t('blankCanvasAgent.startFromScratch') }}
    </Button>
    <Button
      v-if="showAsk"
      :variant="composing ? 'inverted' : 'secondary'"
      size="md"
      :class="composing ? undefined : chipTextClass"
      :aria-pressed="composing"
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
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import { cn } from '@comfyorg/tailwind-utils'

import BlankCanvasOpenFile from './BlankCanvasOpenFile.vue'
import { START_SCREEN_COLUMN } from './startScreenColumn'
import { usePrototypeStates } from './prototype/prototypeStates'

const { composing = false, showAsk = true } = defineProps<{
  composing?: boolean
  /** False while the agent panel is open, so there is one agent composer. */
  showAsk?: boolean
}>()

const emit = defineEmits<{
  ask: []
  templates: []
  blank: []
  openFile: [file: File]
}>()

const { t } = useI18n()
const { chipText } = usePrototypeStates()
// The DS has no filled button with muted text, so Muted overrides the
// secondary variant's text colour.
const chipTextClass = computed(() =>
  chipText.value === 'muted'
    ? 'text-muted-foreground hover:text-foreground'
    : undefined
)
</script>
