<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type {
  AskUnavailablePart,
  NoticePart,
} from '@/workbench/extensions/agent/services/agent/agentMessageParts'

const { part } = defineProps<{ part: NoticePart | AskUnavailablePart }>()

const { t } = useI18n()

const notice = computed<NoticePart>(() =>
  part.type === 'askUnavailable'
    ? { type: 'notice', level: 'warning', text: t('agent.askUnavailable') }
    : part,
)
</script>

<template>
  <div
    :role="notice.level === 'error' ? 'alert' : 'status'"
    :class="
      cn(
        'flex items-start gap-2 rounded-xl border px-3 py-2 text-sm',
        notice.level === 'error'
          ? 'border-destructive/40 text-destructive'
          : 'border-border text-muted-foreground',
      )
    "
  >
    <i aria-hidden="true" class="mt-0.5 icon-[lucide--triangle-alert]" />
    <span class="flex flex-col gap-0.5">
      <span>{{ notice.text }}</span>
      <span
        v-if="notice.retryAfterSeconds !== undefined"
        class="text-xs text-muted-foreground"
      >
        {{
          t('agent.retryAfterSeconds', {
            seconds: notice.retryAfterSeconds,
          })
        }}
      </span>
    </span>
  </div>
</template>
