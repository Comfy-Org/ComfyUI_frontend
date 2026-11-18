<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'

const {
  label,
  onWorkflow = false,
  nodeList = ''
} = defineProps<{
  label: string
  onWorkflow?: boolean
  nodeList?: string
}>()
</script>

<template>
  <TextTooltip :text="nodeList" side="bottom">
    <span
      data-testid="chat-history-node"
      class="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
    >
      <i
        aria-hidden="true"
        data-testid="chat-history-node-icon"
        :class="
          cn(
            'size-3',
            onWorkflow ? 'icon-[lucide--workflow]' : 'icon-[comfy--node]'
          )
        "
      />
      <span class="truncate">{{ label }}</span>
    </span>
  </TextTooltip>
</template>
