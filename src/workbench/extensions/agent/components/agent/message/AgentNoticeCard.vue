<script setup lang="ts">
import Message from '@comfyorg/design-system/message/Message'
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
  <Message
    :severity="notice.level"
    :role="notice.level === 'error' ? 'alert' : 'status'"
    :aria-live="notice.level === 'error' ? 'assertive' : 'polite'"
  >
    <template #icon>
      <i
        aria-hidden="true"
        class="mt-0.5 icon-[lucide--triangle-alert] block"
      />
    </template>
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
  </Message>
</template>
