<script setup lang="ts">
import type { AgentAnswerRequest } from '@comfyorg/ingest-types'
import type { AgentPaywallSurface } from '@/platform/telemetry/types'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type {
  ActivityPart,
  AssistantMessage,
  TextPart
} from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import {
  askIdOf,
  isOpenAskPart
} from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import { htmlReplyAssets } from '@/workbench/extensions/agent/utils/replyAssets'
import { cn } from '@comfyorg/tailwind-utils'
import { renderAgentMarkdownToHtml } from '@/workbench/extensions/agent/utils/renderAgentMarkdownToHtml'

import AgentMessageGroup from './AgentMessageGroup.vue'
import MessageFeedback from './MessageFeedback.vue'
import type { AgentMessageGroup as Group } from './agentMessageGroup'
import { groupMessageParts } from './agentMessageGroup'
import { DEFAULT_AGENT_PAYWALL_PRESENTATION } from '@/workbench/extensions/agent/services/agent/agentPaywallPresentation'
import type {
  AgentPaywallAction,
  AgentPaywallPresentation
} from '@/workbench/extensions/agent/services/agent/agentPaywallPresentation'

const {
  message,
  answeringAskIds = new Set<string>(),
  paywallPresentation = DEFAULT_AGENT_PAYWALL_PRESENTATION
} = defineProps<{
  message: AssistantMessage
  answeringAskIds?: ReadonlySet<string>
  paywallPresentation?: AgentPaywallPresentation
}>()
const { t } = useI18n()

const emit = defineEmits<{
  feedback: [vote: 'up' | 'down' | null]
  answerAsk: [askId: string, answer: AgentAnswerRequest]
  openWorkflow: [askId: string, workflowId: string, workflowName?: string]
  approvalShown: [askId: string, turnId: string, workflowId: string | null]
  paywallAction: [action: AgentPaywallAction, surface: AgentPaywallSurface]
}>()

// Every thinking and tool part of the turn reads as one trace, wherever they fall
// between the reply's text parts, so the completed turn folds into a single summary.
const activityParts = computed<readonly ActivityPart[]>(() =>
  message.parts.filter(
    (part): part is ActivityPart =>
      part.type === 'tool' || part.type === 'thinking'
  )
)

const groups = computed<Group[]>(() => groupMessageParts(message.parts))

function groupKey(group: Group, index: number): string {
  const askId = 'part' in group ? askIdOf(group.part) : undefined
  return askId === undefined ? `group:${index}` : `ask:${askId}`
}

const markdown = computed(() =>
  message.parts
    .filter((part): part is TextPart => part.type === 'text')
    .map((part) => part.text)
    .join('\n\n')
)

const showActions = computed(
  () => !message.streaming && markdown.value.length > 0
)

const replyAssets = computed(() =>
  showActions.value
    ? htmlReplyAssets(renderAgentMarkdownToHtml(markdown.value))
    : []
)

const composing = computed(
  () =>
    message.streaming &&
    message.parts.length > 0 &&
    message.parts.every(
      (part) =>
        !isOpenAskPart(part) && (!('state' in part) || part.state === 'done')
    )
)

// The one live row this message may show, when the trace itself is not carrying
// the signal. Narrating and composing never overlap: narrating needs a streaming
// thinking part, composing needs every part settled.
const status = computed(() => {
  const narrating =
    activityParts.value.length === 0 &&
    (message.thinking || (message.streaming && !message.parts.length))
  if (narrating)
    return {
      icon: 'icon-[lucide--brain]',
      text: message.thinkingText || t('agent.thinking')
    }
  if (composing.value)
    return {
      icon: 'text-muted-foreground icon-[lucide--loader-circle] animate-spin',
      text: t('agent.working')
    }
  return null
})
</script>

<template>
  <div class="space-y-2 pb-4">
    <template v-for="(group, index) in groups" :key="groupKey(group, index)">
      <AgentMessageGroup
        :group
        :streaming="message.streaming"
        :activity-parts="activityParts"
        :answering-ask-ids="answeringAskIds"
        :paywall-presentation="paywallPresentation"
        @answer="(askId, answer) => emit('answerAsk', askId, answer)"
        @approval-shown="
          (askId, workflowId) =>
            emit('approvalShown', askId, message.id, workflowId)
        "
        @open-workflow="
          (askId, workflowId, workflowName) =>
            emit('openWorkflow', askId, workflowId, workflowName)
        "
        @paywall-action="
          (action, surface) => emit('paywallAction', action, surface)
        "
      />
    </template>

    <div
      v-if="status"
      class="flex h-8 items-center gap-2 rounded-lg px-2 text-sm/5 font-normal text-muted-foreground"
    >
      <span :class="cn('size-4 shrink-0', status.icon)" />
      <span class="agent-shimmer-text min-w-0 truncate">{{ status.text }}</span>
    </div>

    <MessageFeedback
      v-if="showActions"
      :markdown
      :assets="replyAssets"
      @feedback="emit('feedback', $event)"
    />
  </div>
</template>
