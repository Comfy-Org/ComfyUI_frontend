<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { AgentAnswerRequest } from '@comfyorg/ingest-types'
import { cn } from '@comfyorg/tailwind-utils'
import type { AgentPaywallSurface } from '@comfyorg/telemetry/types'
import {
  useEventListener,
  useIntersectionObserver,
  useResizeObserver,
} from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useBuiltinSkillsStore } from '@/platform/skills/stores/builtinSkillsStore'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import type { TurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { isCreditsStopPart } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import { DEFAULT_AGENT_PAYWALL_PRESENTATION } from '@/workbench/extensions/agent/services/agent/agentPaywallPresentation'
import type {
  AgentPaywallAction,
  AgentPaywallPresentation,
} from '@/workbench/extensions/agent/services/agent/agentPaywallPresentation'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import type { ConversationEntry } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import type { PromptSnapshot } from '@/workbench/extensions/agent/types/workflowReference'

import AgentMessage from './message/AgentMessage.vue'
import UserMessage from './message/UserMessage.vue'

const {
  entries,
  conversationId,
  retryBlocked = false,
  paywallPresentation = DEFAULT_AGENT_PAYWALL_PRESENTATION,
  editableTurnId = null,
  answeringAskIds = new Set<string>(),
  creditsStopped = false,
} = defineProps<{
  entries: ConversationEntry[]
  conversationId?: string | null
  retryBlocked?: boolean
  paywallPresentation?: AgentPaywallPresentation
  editableTurnId?: TurnId | null
  answeringAskIds?: ReadonlySet<string>
  /** The standing Out of credits card is up for this chat. */
  creditsStopped?: boolean
}>()
const emit = defineEmits<{
  feedback: [turnId: string, vote: 'up' | 'down' | null]
  editPrompt: [prompt: PromptSnapshot]
  answerAsk: [askId: string, answer: AgentAnswerRequest]
  openWorkflow: [askId: string, workflowId: string, workflowName?: string]
  approvalShown: [askId: string, turnId: string, workflowId: string | null]
  openReferenceWorkflow: [workflowId: string, workflowName: string]
  paywallAction: [action: AgentPaywallAction, surface: AgentPaywallSurface]
  retryPending: [clientMessageId: string]
  deletePending: [clientMessageId: string]
  newChat: []
}>()

const { t } = useI18n()
const skills = useSkillPacksStore()
const builtinSkills = useBuiltinSkillsStore()
const conversation = useAgentConversationStore()

function isRetryDisabled(entry: ConversationEntry): boolean {
  if (retryBlocked) return true
  if (entry.role !== 'user' || entry.pending?.status !== 'failed') return false
  const pending = conversation.getPendingSend(entry.pending.clientMessageId)
  return pending ? conversation.isOriginBusy(pending.origin) : false
}
const hasSendingMessage = computed(() =>
  entries.some(
    (entry) => entry.role === 'user' && entry.pending?.status === 'sending',
  ),
)
const hasSkills = computed(() =>
  entries.some((entry) => entry.role === 'user' && entry.skillReference),
)
function refreshSkills(): void {
  void skills.startFlagGate({ fetch: false })
  if (skills.enabled) {
    void skills.refreshPacks()
    void builtinSkills.ensureSkills()
  }
}
// Opening a conversation refreshes the catalog its skills are shown against.
// A live turn's first skill doesn't: the session refreshes when it ends.
watch(
  () => conversation.historySkillNames,
  (names) => {
    if (names.length) refreshSkills()
  },
  { immediate: true },
)
watch([() => skills.enabled, () => skills.scope], () => {
  if (hasSkills.value) refreshSkills()
})

const scrollContainer = ref<HTMLElement>()
const content = ref<HTMLElement>()
const shouldFollowLatest = ref(true)
const atBottom = ref(true)
const bottomGracePx = 16
const followIntentTolerancePx = 1
let pendingProgrammaticScroll: { target: number; frame: number } | undefined
let pendingConversationId: string | undefined

const top = ref<HTMLElement>()
const atTop = ref(true)

useIntersectionObserver(top, ([entry]) => {
  atTop.value = entry?.isIntersecting ?? true
})

function clearPendingProgrammaticScroll(): void {
  if (pendingProgrammaticScroll)
    cancelAnimationFrame(pendingProgrammaticScroll.frame)
  pendingProgrammaticScroll = undefined
}

useEventListener(scrollContainer, 'pointerdown', clearPendingProgrammaticScroll)
useEventListener(scrollContainer, 'keydown', clearPendingProgrammaticScroll)
useEventListener(scrollContainer, 'wheel', clearPendingProgrammaticScroll, {
  passive: true,
})
useEventListener(
  scrollContainer,
  'touchstart',
  clearPendingProgrammaticScroll,
  {
    passive: true,
  },
)

onBeforeUnmount(clearPendingProgrammaticScroll)

function scrollToLatest(): void {
  const element = scrollContainer.value
  if (!element) return
  shouldFollowLatest.value = true
  atBottom.value = true
  const target = Math.max(0, element.scrollHeight - element.clientHeight)
  clearPendingProgrammaticScroll()
  pendingProgrammaticScroll = {
    target,
    frame: requestAnimationFrame(clearPendingProgrammaticScroll),
  }
  if (typeof element.scrollTo === 'function') {
    element.scrollTo({ top: target, behavior: 'instant' })
  } else {
    element.scrollTop = target
  }
}

useEventListener(scrollContainer, 'scroll', () => {
  const element = scrollContainer.value
  if (!element) return
  atBottom.value =
    element.scrollHeight - element.scrollTop - element.clientHeight <=
    bottomGracePx
  if (
    pendingProgrammaticScroll &&
    Math.abs(element.scrollTop - pendingProgrammaticScroll.target) <=
      bottomGracePx
  ) {
    clearPendingProgrammaticScroll()
    return
  }
  shouldFollowLatest.value =
    element.scrollHeight - element.scrollTop - element.clientHeight <=
    followIntentTolerancePx
  clearPendingProgrammaticScroll()
})

function followLatestAfterResize(): void {
  const element = scrollContainer.value
  if (!element || element.clientHeight === 0) return
  atBottom.value =
    element.scrollHeight - element.scrollTop - element.clientHeight <=
    bottomGracePx
  if (shouldFollowLatest.value) scrollToLatest()
}

useResizeObserver(content, followLatestAfterResize)
useResizeObserver(scrollContainer, followLatestAfterResize)

const latestContentSignal = computed(() => {
  const last = entries.at(-1)
  if (!last) return '0'
  if (!('parts' in last))
    return `${entries.length}:${last.pending?.status ?? ''}:${last.pending?.failure?.message ?? ''}`
  const tail = last.parts.at(-1)
  const tailText = tail && 'text' in tail ? tail.text.length : 0
  const settled = last.parts.filter(
    (part) => 'state' in part && part.state === 'done',
  ).length
  return `${entries.length}:${last.streaming}:${last.parts.length}:${settled}:${tailText}`
})

watch(
  () => conversationId,
  (current, previous) => {
    if (current == null || previous == null) return
    pendingConversationId = current
    shouldFollowLatest.value = true
  },
)

watch(
  () => entries,
  async () => {
    if (entries.length === 0) {
      pendingConversationId = undefined
      shouldFollowLatest.value = true
      return
    }
    if (
      pendingConversationId === undefined ||
      pendingConversationId !== conversationId
    )
      return
    pendingConversationId = undefined
    shouldFollowLatest.value = true
    await nextTick()
    scrollToLatest()
  },
)

// A credits stop explains itself at the end of the transcript: the standing
// card, an inline paywall or no-funds pause, or a send refused for credits.
// Reveal it once when each stop lands, even if the user had scrolled up to
// watch the work, and keep following so stop text that arrives later shows
// too. A stop that just stays up does not pull the user back down.
const latestEntryHasCreditsStop = computed(() => {
  const last = entries.at(-1)
  if (!last) return false
  if ('parts' in last) return last.parts.some(isCreditsStopPart)
  return (
    last.pending?.status === 'failed' &&
    last.pending.failure?.kind === 'paywall' &&
    !last.pending.paywallResolved
  )
})
watch(
  () => [creditsStopped, latestEntryHasCreditsStop.value] as const,
  async ([card, inline], [wasCard, wasInline]) => {
    const newStop = (card && !wasCard) || (inline && !wasInline)
    if (!newStop || entries.length === 0) return
    shouldFollowLatest.value = true
    await nextTick()
    if (!shouldFollowLatest.value) return
    scrollToLatest()
  },
)

watch(
  latestContentSignal,
  async () => {
    if (!shouldFollowLatest.value) return
    await nextTick()
    if (!shouldFollowLatest.value) return
    scrollToLatest()
  },
  { flush: 'post', immediate: true },
)
</script>

<template>
  <div data-testid="agent-conversation" class="relative h-full">
    <div
      ref="scrollContainer"
      data-testid="agent-conversation-scroll"
      :class="
        cn(
          'h-full overflow-y-auto',
          !atTop && 'mask-t-from-[calc(100%-2rem)]',
          !atBottom && 'mask-b-from-[calc(100%-2rem)]',
        )
      "
    >
      <div ref="top" />
      <div ref="content" class="mx-auto max-w-[640px] p-4">
        <div class="flex flex-col gap-4">
          <template v-for="entry in entries" :key="`${entry.role}-${entry.id}`">
            <UserMessage
              v-if="entry.role === 'user'"
              :text="entry.text"
              :attachments="entry.attachments"
              :tags="entry.tags"
              :workflow-references="entry.workflowReferences"
              :skill-reference="entry.skillReference"
              :pending="entry.pending"
              :retry-disabled="isRetryDisabled(entry)"
              :paywall-presentation
              :editable="entry.id === editableTurnId"
              @edit="emit('editPrompt', $event)"
              @open-reference-workflow="
                (workflowId: string, workflowName: string) =>
                  emit('openReferenceWorkflow', workflowId, workflowName)
              "
              @retry-pending="emit('retryPending', $event)"
              @delete-pending="emit('deletePending', $event)"
              @new-chat="emit('newChat')"
              @paywall-action="
                (action, surface) => emit('paywallAction', action, surface)
              "
            />
            <AgentMessage
              v-else
              :message="entry"
              :answering-ask-ids
              :paywall-presentation
              @feedback="emit('feedback', entry.id, $event)"
              @answer-ask="(askId, answer) => emit('answerAsk', askId, answer)"
              @approval-shown="
                (askId, turnId, workflowId) =>
                  emit('approvalShown', askId, turnId, workflowId)
              "
              @open-workflow="
                (askId: string, workflowId: string, workflowName?: string) =>
                  emit('openWorkflow', askId, workflowId, workflowName)
              "
              @paywall-action="
                (action, surface) => emit('paywallAction', action, surface)
              "
            />
          </template>
        </div>
      </div>
    </div>

    <div
      role="status"
      :aria-label="hasSendingMessage ? t('agent.sendingMessage') : undefined"
      class="sr-only"
    >
      {{ hasSendingMessage ? t('agent.sendingMessage') : '' }}
    </div>

    <Button
      v-if="!shouldFollowLatest"
      :tooltip="t('agent.latest')"
      type="button"
      variant="secondary"
      size="icon"
      :aria-label="t('agent.latest')"
      class="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full shadow-md ring-1 ring-muted-foreground"
      @click="scrollToLatest"
    >
      <i aria-hidden="true" class="icon-[lucide--chevron-down]" />
    </Button>
  </div>
</template>
