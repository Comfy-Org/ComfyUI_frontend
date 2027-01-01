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
import {
  computed,
  nextTick,
  onBeforeUnmount,
  provide,
  ref,
  shallowRef,
  watch,
} from 'vue'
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

import {
  LATEST_INTENT,
  conversationFollowKey,
  reduceConversationFollow,
} from './conversationFollow'
import type {
  ConversationFollowEvent,
  ConversationFollowIntent,
} from './conversationFollow'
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
const followIntent = shallowRef<ConversationFollowIntent>(LATEST_INTENT)
const atBottom = ref(true)
const withinFollowTolerance = ref(true)
const bottomGracePx = 16
const followIntentTolerancePx = 1
let pendingProgrammaticScroll: { target: number; frame: number } | undefined
let pendingConversationId: string | undefined

const top = ref<HTMLElement>()
const atTop = ref(true)

useIntersectionObserver(top, ([entry]) => {
  atTop.value = entry?.isIntersecting ?? true
})

function dispatchFollow(event: ConversationFollowEvent): void {
  followIntent.value = reduceConversationFollow(followIntent.value, event)
}

function clearPendingProgrammaticScroll(): void {
  if (pendingProgrammaticScroll)
    cancelAnimationFrame(pendingProgrammaticScroll.frame)
  pendingProgrammaticScroll = undefined
}

function isWithinBottom(element: HTMLElement, tolerancePx: number): boolean {
  return (
    element.scrollHeight - element.scrollTop - element.clientHeight <=
    tolerancePx
  )
}

function syncBottomFlags(element: HTMLElement): void {
  atBottom.value = isWithinBottom(element, bottomGracePx)
  withinFollowTolerance.value = isWithinBottom(element, followIntentTolerancePx)
}

const TRANSCRIPT_INTERACTION_EVENTS = new Set([
  'pointerdown',
  'keydown',
  'touchstart',
])

function isTranscriptInteraction(
  event: Event,
  container: HTMLElement,
): boolean {
  return (
    TRANSCRIPT_INTERACTION_EVENTS.has(event.type) && event.target !== container
  )
}

function isIgnoredWheel(event: Event, atEnd: boolean): boolean {
  return (
    event instanceof WheelEvent &&
    (event.deltaY === 0 || (atEnd && event.deltaY < 0))
  )
}

function handleUserScrollInput(event: Event): void {
  clearPendingProgrammaticScroll()
  const element = scrollContainer.value
  if (followIntent.value.kind !== 'paused' || !element) return
  if (isTranscriptInteraction(event, element)) return
  const atEnd = isWithinBottom(element, followIntentTolerancePx)
  if (isIgnoredWheel(event, atEnd)) return
  dispatchFollow({
    type: 'user_input',
    atEnd,
  })
}

useEventListener(scrollContainer, 'pointerdown', handleUserScrollInput)
useEventListener(scrollContainer, 'keydown', handleUserScrollInput)
useEventListener(scrollContainer, 'wheel', handleUserScrollInput, {
  passive: true,
})
useEventListener(scrollContainer, 'touchstart', handleUserScrollInput, {
  passive: true,
})

onBeforeUnmount(clearPendingProgrammaticScroll)

function traceToggled(traceId: string, open: boolean): void {
  dispatchFollow({ type: 'trace_toggled', traceId, open })
}

function traceSettled(traceId: string): void {
  const element = scrollContainer.value
  if (
    followIntent.value.kind !== 'paused' ||
    !followIntent.value.traceIds.has(traceId) ||
    !element
  )
    return
  dispatchFollow({
    type: 'trace_settled',
    traceId,
    atEnd: isWithinBottom(element, followIntentTolerancePx),
  })
}

provide(conversationFollowKey, { traceToggled, traceSettled })

function scrollToLatest(): void {
  const element = scrollContainer.value
  if (!element) return
  dispatchFollow({ type: 'reset_to_latest' })
  atBottom.value = true
  withinFollowTolerance.value = true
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
  syncBottomFlags(element)
  if (
    pendingProgrammaticScroll &&
    Math.abs(element.scrollTop - pendingProgrammaticScroll.target) <=
      bottomGracePx
  ) {
    clearPendingProgrammaticScroll()
    return
  }
  dispatchFollow({
    type: 'scrolled',
    atEnd: isWithinBottom(element, followIntentTolerancePx),
  })
  clearPendingProgrammaticScroll()
})

function followLatestAfterResize(): void {
  const element = scrollContainer.value
  if (!element || element.clientHeight === 0) return
  syncBottomFlags(element)
  if (followIntent.value.kind === 'latest') scrollToLatest()
}

useResizeObserver(content, followLatestAfterResize)
useResizeObserver(scrollContainer, followLatestAfterResize)

const showLatest = computed(
  () =>
    followIntent.value.kind === 'reading' ||
    (followIntent.value.kind === 'paused' && !withinFollowTolerance.value),
)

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
    dispatchFollow({ type: 'reset_to_latest' })
  },
)

watch(
  () => entries,
  async () => {
    if (entries.length === 0) {
      pendingConversationId = undefined
      dispatchFollow({ type: 'reset_to_latest' })
      return
    }
    if (
      pendingConversationId === undefined ||
      pendingConversationId !== conversationId
    )
      return
    pendingConversationId = undefined
    dispatchFollow({ type: 'reset_to_latest' })
    await nextTick()
    scrollToLatest()
  },
)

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
    if (followIntent.value.kind === 'paused') return
    dispatchFollow({ type: 'reset_to_latest' })
    await nextTick()
    if (followIntent.value.kind !== 'latest') return
    scrollToLatest()
  },
)

watch(
  latestContentSignal,
  async () => {
    if (followIntent.value.kind !== 'latest') return
    await nextTick()
    if (followIntent.value.kind !== 'latest') return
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
          followIntent.kind === 'paused' && '[overflow-anchor:none]',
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
      v-if="showLatest"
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
