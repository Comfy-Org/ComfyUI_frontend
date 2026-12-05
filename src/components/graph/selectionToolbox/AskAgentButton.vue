<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import type { SnippetStatus } from '@/workbench/extensions/agent/canvasSnippets/canvasSnippetStore'

const { status } = defineProps<{ status?: SnippetStatus }>()
const emit = defineEmits<{ click: [] }>()

const { t } = useI18n()

const DOT: Record<SnippetStatus, string> = {
  queued: 'bg-muted-foreground',
  working: 'bg-muted-foreground motion-safe:animate-pulse',
  done: 'bg-foreground',
  needsYou: 'bg-warning',
  failed: 'bg-destructive'
}
</script>

<template>
  <Button
    variant="inverted"
    :tooltip="t('agent.nodeAsk.button')"
    :aria-label="t('agent.nodeAsk.button')"
    data-testid="selection-toolbox-ask-agent"
    :data-snippet-status="status"
   
    @click="emit('click')"
  >
    <i aria-hidden="true" class="icon-[lucide--astroid]" />
    <span
      v-if="status"
      aria-hidden="true"
      :class="
        cn(
          'absolute -top-0.5 -right-0.5 size-2 rounded-full ring-2 ring-background',
          DOT[status]
        )
      "
    />
  </Button>
</template>
