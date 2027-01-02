<template>
  <CollapsibleRoot
    class="flex flex-col gap-4 border-t border-border/60 pt-3"
    data-testid="mcp-disconnect"
  >
    <CollapsibleTrigger as-child>
      <Button variant="textonly" class="group -ml-2 self-start">
        {{ $t('mcpSettings.disconnect.heading') }}
        <i
          class="icon-[lucide--chevron-down] transition-transform group-data-[state=open]:rotate-180"
          aria-hidden="true"
        />
      </Button>
    </CollapsibleTrigger>
    <CollapsibleContent class="flex flex-col gap-2">
      <i18n-t
        :keypath="disconnect.key"
        tag="p"
        class="m-0 text-sm text-muted-foreground"
      >
        <template
          v-for="(value, name) in disconnect.values"
          :key="name"
          #[name]
        >
          <code class="font-mono text-xs">{{ value }}</code>
        </template>
      </i18n-t>
      <McpCopyField
        v-if="disconnect.copy"
        :copy="disconnect.copy"
        @copy="emit('copy', $event)"
      />
    </CollapsibleContent>
  </CollapsibleRoot>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from 'reka-ui'

import McpCopyField from '@/platform/mcpSettings/components/McpCopyField.vue'
import type {
  McpCopyValue,
  McpDisconnect,
} from '@/platform/mcpSettings/mcpAssistants'

const { disconnect } = defineProps<{ disconnect: McpDisconnect }>()

const emit = defineEmits<{ copy: [copy: McpCopyValue] }>()
</script>
