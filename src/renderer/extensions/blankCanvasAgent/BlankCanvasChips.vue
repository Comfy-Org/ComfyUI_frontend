<template>
  <div
    class="flex flex-wrap items-center justify-center gap-2"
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
      <i class="icon-[lucide--sparkles]" />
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

import BlankCanvasOpenFile from './BlankCanvasOpenFile.vue'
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
