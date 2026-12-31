<template>
  <div class="flex flex-col gap-2" data-testid="mcp-add-action">
    <Button
      as="a"
      :href="action.href"
      target="_blank"
      rel="noopener noreferrer"
      variant="inverted"
      size="lg"
      class="w-fit"
      data-testid="mcp-add-button"
      @click="emit('open')"
    >
      {{ $t('mcpSettings.cloud.addTo', { assistant }) }}
      <i class="icon-[lucide--arrow-up-right]" aria-hidden="true" />
    </Button>
    <p v-if="action.noteKey" class="m-0 text-sm text-muted-foreground">
      {{ $t(action.noteKey) }}
    </p>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

import type { McpAddAction } from '@/platform/mcpSettings/mcpSetupPlans'

const { action, assistant } = defineProps<{
  action: McpAddAction
  assistant: string
}>()

const emit = defineEmits<{ open: [] }>()
</script>
