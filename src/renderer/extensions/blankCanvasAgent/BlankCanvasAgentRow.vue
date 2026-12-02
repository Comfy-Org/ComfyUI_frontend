<template>
  <Button
    variant="textonly"
    size="unset"
    :class="
      cn(
        'h-auto w-full justify-start gap-3 rounded-lg bg-secondary/30 p-2 text-left whitespace-normal hover:bg-secondary/50',
        active && 'bg-secondary/50 ring-1 ring-ring'
      )
    "
    :disabled
    data-testid="blank-canvas-agent-ask-row"
    @click="emit('ask')"
  >
    <span
      class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary"
      aria-hidden="true"
    >
      <i class="icon-[lucide--astroid]" />
    </span>
    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
      <span class="text-sm font-medium text-foreground">
        {{
          afterMatch
            ? t('blankCanvasAgent.notQuiteIt')
            : t('blankCanvasAgent.askTheAgent')
        }}
      </span>
      <span class="truncate text-xs font-normal text-muted-foreground">
        {{ t('blankCanvasAgent.buildsWorkflowFor', { query }) }}
      </span>
    </span>
    <Badge variant="outline" class="text-muted-foreground" aria-hidden="true">
      <i class="icon-[lucide--corner-down-left] size-3" />
    </Badge>
  </Button>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'

/** DES-1383 prototype: the "Ask the agent" row under the blank canvas prompt. */
const {
  query,
  afterMatch = false,
  active = false,
  disabled = false
} = defineProps<{
  query: string
  /** Shown under a strong template match: "Not quite it? Ask the agent". */
  afterMatch?: boolean
  active?: boolean
  disabled?: boolean
}>()

const emit = defineEmits<{ ask: [] }>()

const { t } = useI18n()
</script>
