<template>
  <ol class="m-0 flex list-none flex-col gap-4 p-0" role="list">
    <li
      v-for="(step, index) in steps"
      :key="step.key"
      class="flex gap-3"
      data-testid="mcp-step"
    >
      <span
        class="grid size-6 shrink-0 place-items-center rounded-full bg-background text-xs text-muted-foreground"
        aria-hidden="true"
      >
        {{ index + 1 }}
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-2">
        <i18n-t
          v-if="step.link"
          :keypath="step.key"
          tag="span"
          class="text-sm/6"
        >
          <template #link>
            <a
              :href="step.link.href"
              target="_blank"
              rel="noopener noreferrer"
              class="underline underline-offset-2"
              @click="emit('track', step.link.action)"
              >{{ $t(step.link.labelKey) }}</a
            >
          </template>
        </i18n-t>
        <span v-else class="text-sm/6">{{ $t(step.key) }}</span>
        <McpCopyField
          v-if="step.copy"
          :copy="step.copy"
          @copy="emit('copy', $event)"
        />
      </div>
    </li>
  </ol>
</template>

<script setup lang="ts">
import type { McpSettingsAction } from '@comfyorg/telemetry/types'

import McpCopyField from '@/platform/mcpSettings/components/McpCopyField.vue'
import type {
  McpCopyValue,
  McpStep,
} from '@/platform/mcpSettings/mcpAssistants'

const { steps } = defineProps<{ steps: readonly McpStep[] }>()

const emit = defineEmits<{
  copy: [copy: McpCopyValue]
  track: [action: McpSettingsAction]
}>()
</script>
