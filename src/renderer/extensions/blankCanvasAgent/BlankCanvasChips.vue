<template>
  <div
    :class="
      cn(
        'flex w-full flex-wrap items-center justify-center',
        look === 'links' ? 'gap-1' : 'gap-2',
        START_SCREEN_COLUMN
      )
    "
    data-testid="blank-canvas-agent-chips"
  >
    <Button
      :variant="variant"
      :size="size"
      :class="chipTextClass"
      data-testid="blank-canvas-chip-templates"
      @click="emit('templates')"
    >
      <i class="icon-[lucide--layout-template]" />
      {{ t('blankCanvasAgent.templates') }}
    </Button>
    <BlankCanvasOpenFile
      as="chip"
      :chip-variant="variant"
      :chip-size="size"
      :chip-class="chipTextClass"
      @open="emit('openFile', $event)"
    />
    <Button
      :variant="variant"
      :size="size"
      :class="chipTextClass"
      :tooltip="t('blankCanvasAgent.doubleClickHint')"
      data-testid="blank-canvas-chip-blank"
      @click="emit('blank')"
    >
      <i class="icon-[lucide--square-dashed]" />
      {{ t('blankCanvasAgent.startFromScratch') }}
    </Button>
    <Button
      :variant="composing ? 'inverted' : variant"
      :size="size"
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

const { composing = false, look = 'chips' } = defineProps<{
  composing?: boolean
  /** Filled chips, or a quiet row of text buttons. */
  look?: 'chips' | 'links'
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
const variant = computed(() =>
  look === 'links' ? 'muted-textonly' : 'secondary'
)
const size = computed(() => (look === 'links' ? 'sm' : 'md'))
const chipTextClass = computed(() =>
  look === 'chips' && chipText.value === 'muted'
    ? 'text-muted-foreground hover:text-foreground'
    : undefined
)
</script>
