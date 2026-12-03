<template>
  <div
    class="flex flex-wrap items-center justify-center gap-2"
    data-testid="blank-canvas-agent-chips"
  >
    <Button
      :variant="composing ? 'inverted' : 'secondary'"
      size="lg"
      class="rounded-full"
      :aria-pressed="composing"
      data-testid="blank-canvas-chip-ask"
      @click="emit('ask')"
    >
      <i class="icon-[lucide--sparkles]" />
      {{ t('blankCanvasAgent.askAgentChip') }}
    </Button>
    <Button
      variant="secondary"
      size="lg"
      class="rounded-full"
      data-testid="blank-canvas-chip-templates"
      @click="emit('templates')"
    >
      <i class="icon-[lucide--layout-template]" />
      {{ t('blankCanvasAgent.templates') }}
    </Button>
    <Button
      variant="secondary"
      size="lg"
      class="rounded-full"
      data-testid="blank-canvas-chip-blank"
      @click="emit('blank')"
    >
      <i class="icon-[lucide--plus]" />
      {{ t('blankCanvasAgent.blankCanvas') }}
    </Button>
    <BlankCanvasOpenFile as="chip" @open="emit('openFile', $event)" />
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import BlankCanvasOpenFile from './BlankCanvasOpenFile.vue'

const { composing = false } = defineProps<{ composing?: boolean }>()

const emit = defineEmits<{
  ask: []
  templates: []
  blank: []
  openFile: [file: File]
}>()

const { t } = useI18n()
</script>
