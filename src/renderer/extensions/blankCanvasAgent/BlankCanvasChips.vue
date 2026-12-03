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
      :size="chipSize"
      :class="chipTextClass"
      data-testid="blank-canvas-chip-blank"
      @click="emit('blank')"
    >
      <i class="icon-[lucide--square-dashed]" />
      {{ t('blankCanvasAgent.startFromScratch') }}
    </Button>
    <Button
      :variant="composing ? 'inverted' : 'secondary'"
      :size="chipSize"
      :class="composing ? undefined : chipTextClass"
      :aria-pressed="composing"
      data-testid="blank-canvas-chip-ask"
      @click="emit('ask')"
    >
      <!-- The same icon as the top bar's Agent button, filled while active. -->
      <i
        :class="
          composing ? 'icon-[comfy--astroid-filled]' : 'icon-[lucide--astroid]'
        "
      />
      {{ t('blankCanvasAgent.askAgentChip') }}
    </Button>
    <Button
      variant="secondary"
      :size="chipSize"
      :class="chipTextClass"
      data-testid="blank-canvas-chip-templates"
      @click="emit('templates')"
    >
      <i class="icon-[lucide--layout-template]" />
      {{ t('blankCanvasAgent.templates') }}
    </Button>
    <BlankCanvasOpenFile
      as="chip"
      :chip-size
      :chip-class="chipTextClass"
      @open="emit('openFile', $event)"
    />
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

const { composing = false } = defineProps<{ composing?: boolean }>()

const emit = defineEmits<{
  ask: []
  templates: []
  blank: []
  openFile: [file: File]
}>()

const { t } = useI18n()
const { chipSize, chipText } = usePrototypeStates()
// The DS has no filled button with muted text, so Muted overrides the
// secondary variant's text colour.
const chipTextClass = computed(() =>
  chipText.value === 'muted'
    ? 'text-muted-foreground hover:text-foreground'
    : undefined
)
</script>
