<template>
  <div
    class="flex min-w-0 items-start gap-2 rounded-lg bg-background py-1 pr-1 pl-3"
    data-testid="mcp-copy-field"
  >
    <pre
      class="m-0 max-h-64 min-w-0 flex-1 overflow-auto py-1.5 font-mono text-xs/5 whitespace-pre text-foreground"
      >{{ copy.value }}</pre>
    <Button
      variant="muted-textonly"
      size="icon"
      class="shrink-0"
      :aria-label="$t(copy.labelKey)"
      @click="emit('copy', copy)"
    >
      <i class="icon-[lucide--copy]" aria-hidden="true" />
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

import type { McpCopyValue } from '@/platform/mcpSettings/mcpAssistants'

const { copy } = defineProps<{ copy: McpCopyValue }>()

const emit = defineEmits<{ copy: [copy: McpCopyValue] }>()
</script>
