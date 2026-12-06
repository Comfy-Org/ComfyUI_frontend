<script setup lang="ts">
import type { AgentAnswerRequest } from '@comfyorg/ingest-types'
import type { AgentPaywallSurface } from '@comfyorg/telemetry/types'
import {
  useEventListener,
  useIntersectionObserver,
  useResizeObserver
} from '@vueuse/core'
import {
  computed,
  nextTick,
  onBeforeUnmount,
  provide,
  ref,
  shallowRef,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { useBuiltinSkillsStore } from '@/platform/skills/stores/builtinSkillsStore'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'

import { cn } from '@comfyorg/tailwind-utils'

import { DEFAULT_AGENT_PAYWALL_PRESENTATION } from '@/workbench/extensions/agent/services/agent/agentPaywallPresentation'
import type {
  AgentPaywallAction,
  AgentPaywallPresentation
} from '@/workbench/extensions/agent/services/agent/agentPaywallPresentation'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import type { ConversationEntry } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import type { TurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type { PromptSnapshot } from '@/workbench/extensions/agent/types/workflowReference'

import { conversationFollowKey } from './conversationFollow'
import AgentMessage from './message/AgentMessage.vue'
import UserMessage from './message/UserMessage.vue'

const {
  entries,
  conversationId,
  retryBlocked = false,
  paywallPresentation = DEFAULT_AGENT_PAYWALL_PRESENTATION,
  editableTurnId = null,
  answeringAskIds = new Set<string>()
} = defineProps<{
  entries: ConversationEntry[]
  conversationId?: string | null
  retryBlocked?: boolean
  paywallPresentation?: AgentPaywallPresentation
  editableTurnId?: TurnId | null
  answeringAskIds?: ReadonlySet<string>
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
    (entry) => entry.role === 'user' && entry.pending?.status === 'sending'
  )
)
const hasSkills = computed(() =>
  entries.some((entry) => entry.role === 'user' && entry.skillReference)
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
  { immediate: true }
)
watch([() => skills.enabled, () => skills.scope], () => {
  if (hasSkills.value) refreshSkills()
})

type FollowIntent =
  | { kind: 'latest' }
  | { kind: 'reading' }
  | { kind: 'paused'; traceId: string }

const LATEST_INTENT: FollowIntent = { kind: 'latest' }
const READING_INTENT: FollowIntent = { kind: 'reading' }

const scrollContainer = ref<HTMLElement>()
const content = ref<HTMLElement>()
const followIntent = shallowRef<FollowIntent>(LATEST_INTENT)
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

function distanceFromBottom(element: HTMLElement): number {
  return element.scrollHeight - element.scrollTop - element.clientHeight
}

function isAtBottom(element: HTMLElement): boolean {
  return distanceFromBottom(element) <= bottomGracePx
}

function followIntentWithin(
  element: HTMLElement,
  tolerancePx: number
): FollowIntent {
  return distanceFromBottom(element) <= tolerancePx
    ? LATEST_INTENT
    : READING_INTENT
}

function handleUserScrollInput(event: Event): void {
  clearPendingProgrammaticScroll()
  const element = scrollContainer.value
  if (followIntent.value.kind !== 'paused' || !element) return
  const pressedTranscriptContent =
    event.type === 'pointerdown' && event.target !== element
  if (pressedTranscriptContent) return
  followIntent.value = followIntentWithin(element, bottomGracePx)
}

useEventListener(scrollContainer, 'pointerdown', handleUserScrollInput)
useEventListener(scrollContainer, 'keydown', handleUserScrollInput)
useEventListener(scrollContainer, 'wheel', handleUserScrollInput, {
  passive: true
})
useEventListener(scrollContainer, 'touchstart', handleUserScrollInput, {
  passive: true
})

onBeforeUnmount(clearPendingProgrammaticScroll)

function pauseForTrace(traceId: string, opening: boolean): void {
  if (!opening && followIntent.value.kind === 'latest') return
  followIntent.value = { kind: 'paused', traceId }
}

function settleTrace(traceId: string): void {
  const element = scrollContainer.value
  if (
    followIntent.value.kind !== 'paused' ||
    followIntent.value.traceId !== traceId ||
    !element
  )
    return
  followIntent.value = followIntentWithin(element, bottomGracePx)
}

provide(conversationFollowKey, { pauseForTrace, settleTrace })

function scrollToLatest(): void {
  const element = scrollContainer.value
  if (!element) return
  followIntent.value = LATEST_INTENT
  atBottom.value = true
  const target = Math.max(0, element.scrollHeight - element.clientHeight)
  clearPendingProgrammaticScroll()
  pendingProgrammaticScroll = {
    target,
    frame: requestAnimationFrame(clearPendingProgrammaticScroll)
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
  atBottom.value = isAtBottom(element)
  if (
    pendingProgrammaticScroll &&
    Math.abs(element.scrollTop - pendingProgrammaticScroll.target) <=
      bottomGracePx
  ) {
    clearPendingProgrammaticScroll()
    return
  }
  if (followIntent.value.kind !== 'paused')
    followIntent.value = followIntentWithin(element, followIntentTolerancePx)
  clearPendingProgrammaticScroll()
})

function followLatestAfterResize(): void {
  const element = scrollContainer.value
  if (!element || element.clientHeight === 0) return
  atBottom.value = isAtBottom(element)
  if (followIntent.value.kind === 'latest') scrollToLatest()
}

useResizeObserver(content, followLatestAfterResize)
useResizeObserver(scrollContainer, followLatestAfterResize)

const showLatest = computed(
  () =>
    followIntent.value.kind === 'reading' ||
    (followIntent.value.kind === 'paused' && !atBottom.value)
)

const latestContentSignal = computed(() => {
  const last = entries.at(-1)
  if (!last) return '0'
  if (!('parts' in last))
    return `${entries.length}:${last.pending?.status ?? ''}:${last.pending?.failure?.message ?? ''}`
  const tail = last.parts.at(-1)
  const tailText = tail && 'text' in tail ? tail.text.length : 0
  const settled = last.parts.filter(
    (part) => 'state' in part && part.state === 'done'
  ).length
  return `${entries.length}:${last.streaming}:${last.parts.length}:${settled}:${tailText}`
})

watch(
  () => conversationId,
  (current, previous) => {
    if (current == null || previous == null) return
    pendingConversationId = current
    followIntent.value = LATEST_INTENT
  }
)

watch(
  () => entries,
  async () => {
    if (entries.length === 0) {
      pendingConversationId = undefined
      followIntent.value = LATEST_INTENT
      return
    }
    if (
      pendingConversationId === undefined ||
      pendingConversationId !== conversationId
    )
      return
    pendingConversationId = undefined
    followIntent.value = LATEST_INTENT
    await nextTick()
    scrollToLatest()
  }
)

watch(
  latestContentSignal,
  async () => {
    if (followIntent.value.kind !== 'latest') return
    await nextTick()
    if (followIntent.value.kind !== 'latest') return
    scrollToLatest()
  },
  { flush: 'post', immediate: true }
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
          followIntent.kind === 'paused' && '[overflow-anchor:none]'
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
