<template>
  <div
    class="flex min-w-0 items-start gap-2 rounded-lg bg-background py-1 pr-1 pl-3"
  >
    <pre
      class="m-0 max-h-64 min-w-0 flex-1 overflow-auto py-1.5 font-mono text-xs/5 whitespace-pre text-foreground"
      >{{ value }}</pre>
    <Button
      variant="muted-textonly"
      size="icon"
      class="shrink-0"
      :aria-label="label"
      data-testid="mcp-copy"
      @click="emit('copy')"
    >
      <i class="icon-[lucide--copy]" aria-hidden="true" />
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

const { value, label } = defineProps<{
  value: string
  label: string
}>()

const emit = defineEmits<{ copy: [] }>()
</script>
