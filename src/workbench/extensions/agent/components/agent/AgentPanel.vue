<script setup lang="ts">
import type { AgentAnswerRequest } from '@comfyorg/ingest-types'
import type {
  AgentFreeUseNoticeMetadata,
  AgentPaywallSurface,
  AgentStopMethod,
  AgentThreadStartSource,
} from '@comfyorg/telemetry/types'
import { useTimeoutFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import type { SkillPack } from '@/platform/skills/types'
import type { FollowLanding } from '@/workbench/extensions/agent/composables/agent/useAgentWorkflowChatFollow'
import type { SelectedNode } from '@/workbench/extensions/agent/composables/agent/useCanvasSelection'
import type { FreeUseVariant } from '@/workbench/extensions/agent/experiments/freeUsePlacement'
import type { TurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { isOpenAskPart } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import { DEFAULT_AGENT_PAYWALL_PRESENTATION } from '@/workbench/extensions/agent/services/agent/agentPaywallPresentation'
import type {
  AgentPaywallAction,
  AgentPaywallPresentation,
} from '@/workbench/extensions/agent/services/agent/agentPaywallPresentation'
import { isOwnLimitWait } from '@/workbench/extensions/agent/services/agent/turnWaitHint'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import type { ConversationEntry } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type { AgentPanelView } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type { ActiveTab } from '@/workbench/extensions/agent/types/activeTab'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { AgentGreeting } from '@/workbench/extensions/agent/types/proactiveGreeting'
import type {
  WorkflowReference,
  WorkflowReferenceMetadata,
  WorkflowReferenceOption,
} from '@/workbench/extensions/agent/types/workflowReference'
import type { HistoryGroups } from '@/workbench/extensions/agent/utils/chatHistoryGroups'

import AgentCostNotice from './AgentCostNotice.vue'
import AgentFeedbackCaption from './AgentFeedbackCaption.vue'
import AgentNpsCard from './AgentNpsCard.vue'
import AgentPanelChatControls from './AgentPanelChatControls.vue'
import AgentSkillsScreen from './AgentSkillsScreen.vue'
import AgentSyncRetryAlert from './AgentSyncRetryAlert.vue'
import ChatHistoryScreen from './ChatHistoryScreen.vue'
import Composer from './Composer.vue'
import ConversationView from './ConversationView.vue'
import FreeUseNotice from './FreeUseNotice.vue'
import AgentPaywallCard from './message/AgentPaywallCard.vue'
import NewChatScreen from './NewChatScreen.vue'
import PanelHeader from './PanelHeader.vue'
import RunNoticeBanner from './RunNoticeBanner.vue'
import TurnWaitNotice from './TurnWaitNotice.vue'

const {
  entries,
  userName,
  streaming = false,
  submitting = false,
  canAttach = false,
  canOpenAssets = false,
  isMaximized = false,
  selectionTags = [],
  hasNodeSelectionModeAddition = false,
  nodeReferenceDisabledReason,
  availableWorkflows = [],
  selectWorkflowReference,
  savingReference = false,
  derivingWorkflow = false,
  editableWorkflowId,
  activeTab = null,
  visibleTabPath = null,
  workflowDetached = false,
  targetRestoring = false,
  targetUnavailable = false,
  canvasEmptyAfterTurn = false,
  getMentionNodes = () => [],
  paywallPresentation = DEFAULT_AGENT_PAYWALL_PRESENTATION,
  creditsExhausted = false,
  sessionId = null,
  chatKey,
  currentChatReady = false,
  customTitle,
  openingWorkflowName,
  landing = null,
  historyGroups,
  selectHistory = async () => false,
  editableTurnId = null,
  answeringAskIds = new Set<string>(),
  freeUsePlacement = 'control',
  showAgentCostNotice = false,
  syncRetryAvailable = false,
  retryBlocked = false,
  greeting,
  blocked = false,
} = defineProps<{
  entries: ConversationEntry[]
  userName?: string
  streaming?: boolean
  submitting?: boolean
  canAttach?: boolean
  canOpenAssets?: boolean
  isMaximized?: boolean
  selectionTags?: SelectedNode[]
  hasNodeSelectionModeAddition?: boolean
  nodeReferenceDisabledReason?: string
  availableWorkflows?: WorkflowReferenceOption[]
  selectWorkflowReference?: (
    workflow: WorkflowReferenceOption,
  ) => Promise<WorkflowReferenceMetadata | undefined>
  savingReference?: boolean
  derivingWorkflow?: boolean
  editableWorkflowId?: string
  activeTab?: ActiveTab | null
  visibleTabPath?: string | null
  workflowDetached?: boolean
  targetRestoring?: boolean
  targetUnavailable?: boolean
  canvasEmptyAfterTurn?: boolean
  getMentionNodes?: () => SelectedNode[]
  paywallPresentation?: AgentPaywallPresentation
  /**
   * The workspace is out of credits right now, and no inline paywall card is
   * already on screen saying so. Renders the standing surface beside the
   * composer; see AgentPanelRoot's `creditsExhausted` for why it exists.
   */
  creditsExhausted?: boolean
  sessionId?: string | null
  chatKey?: string
  currentChatReady?: boolean
  customTitle?: string
  openingWorkflowName?: string
  landing?: FollowLanding | null
  historyGroups: HistoryGroups
  selectHistory?: (id: string, isCurrent: () => boolean) => Promise<boolean>
  editableTurnId?: TurnId | null
  answeringAskIds?: ReadonlySet<string>
  freeUsePlacement?: FreeUseVariant
  showAgentCostNotice?: boolean
  syncRetryAvailable?: boolean
  retryBlocked?: boolean
  greeting?: AgentGreeting
  blocked?: boolean
}>()
type AgentPanelNewChatSource =
  | Extract<
      AgentThreadStartSource,
      'new_chat_button' | 'skills_create_with_agent' | 'skills_edit_with_agent'
    >
  | 'history_back'

const emit = defineEmits<{
  send: [
    text: string,
    attachments: ComposerAttachment[],
    workflowReferences?: WorkflowReference[],
  ]
  stop: [method: AgentStopMethod]
  attach: []
  attachFiles: [files: File[]]
  removeAttachment: [id: string]
  openAssets: []
  selectNodes: []
  removeTag: [id: string]
  mentionPick: [node: SelectedNode]
  requestWorkflowReferences: []
  removeWorkflowReference: [id: string]
  feedback: [turnId: string, vote: 'up' | 'down' | null]
  paywallAction: [action: AgentPaywallAction, surface: AgentPaywallSurface]
  retryPending: [clientMessageId: string]
  deletePending: [clientMessageId: string]
  standingPaywallShown: []
  newChat: [source: AgentPanelNewChatSource]
  startTour: []
  toggleSize: []
  close: []
  openHistory: []
  deleteHistory: [id: string]
  copyHistory: [id: string]
  renameHistory: [id: string, title: string]
  renameChat: [title: string]
  answerAsk: [askId: string, answer: AgentAnswerRequest]
  openWorkflow: [askId: string, workflowId: string, workflowName?: string]
  approvalShown: [askId: string, turnId: string, workflowId: string | null]
  openReferenceWorkflow: [workflowId: string, workflowName: string]
  showTarget: []
  freeUseNotice: [metadata: AgentFreeUseNoticeMetadata]
  retrySync: []
  retryLanding: []
}>()

const openingChat = computed(() => openingWorkflowName !== undefined)
const boundToTab = computed(() => !workflowDetached && activeTab !== null)
const turnInFlight = computed(() => streaming || submitting)

const detachedChatUnavailable = computed(
  () => workflowDetached && sessionId !== null && !targetRestoring,
)

const targetNotice = computed(() => {
  if (openingChat.value) return undefined
  if (canvasEmptyAfterTurn) return 'emptyCanvas'
  if (targetUnavailable || detachedChatUnavailable.value) return 'unavailable'
  if (!boundToTab.value) return undefined
  if (visibleTabPath !== null && visibleTabPath !== activeTab?.path)
    return 'mismatch'
  return undefined
})

const { t } = useI18n()
const composerStore = useAgentComposerStore()
const panelStore = useAgentPanelStore()
const skillsStore = useSkillPacksStore()
const { view } = storeToRefs(panelStore)

function activeOwnLimitWait(
  entry: ConversationEntry,
): { key: string; limit: number | undefined } | null {
  if (
    entry.role !== 'assistant' ||
    !entry.streaming ||
    entry.waitHint === undefined ||
    !isOwnLimitWait(entry.waitHint) ||
    entry.parts.some(isOpenAskPart)
  )
    return null
  const key = `${entry.waitHint.messageId ?? entry.id}:${entry.waitHint.episode}`
  return { key, limit: entry.waitHint.limit }
}

const visibleOwnLimitWait = computed(() => {
  if (openingChat.value) return null
  for (let i = entries.length - 1; i >= 0; i--) {
    const candidate = activeOwnLimitWait(entries[i])
    if (candidate === null) continue
    return panelStore.isTurnWaitDismissed(candidate.key) ? null : candidate
  }
  return null
})
const hasVisibleOwnLimitWait = computed(
  () => visibleOwnLimitWait.value !== null,
)
const visibleOwnLimit = computed(() => visibleOwnLimitWait.value?.limit)

function dismissOwnLimitWait(): void {
  if (visibleOwnLimitWait.value)
    panelStore.dismissTurnWait(visibleOwnLimitWait.value.key)
}
const showHistory = computed(() => view.value.screen === 'history')
const showSkills = computed(() => view.value.screen === 'skills')
const showChat = computed(() => view.value.screen === 'chat')
const loadingHistoryId = computed(() =>
  view.value.screen === 'history' && view.value.selection.status === 'loading'
    ? view.value.selection.id
    : null,
)
const failedHistoryId = computed(() =>
  view.value.screen === 'history' && view.value.selection.status === 'failed'
    ? view.value.selection.id
    : null,
)
onScopeDispose(panelStore.interruptHistorySelection)

watch(
  [showChat, () => creditsExhausted],
  ([chatVisible, exhausted]) => {
    if (chatVisible && exhausted) emit('standingPaywallShown')
  },
  { immediate: true },
)

function onNewChat(source: AgentPanelNewChatSource = 'new_chat_button'): void {
  view.value = { screen: 'chat' }
  emit('newChat', source)
}
function onOpenHistory(): void {
  view.value = {
    screen: 'history',
    previousThreadId: sessionId,
    selection: { status: 'idle' },
  }
  emit('openHistory')
}
async function openHistoryChat(
  id: string,
  onFailure: 'stay' | 'leave',
): Promise<void> {
  if (view.value.screen !== 'history' || loadingHistoryId.value === id) return
  const opening: AgentPanelView = {
    ...view.value,
    selection: { status: 'loading', id },
  }
  view.value = opening
  const isCurrent = () => view.value === opening
  let opened = false
  try {
    opened = await selectHistory(id, isCurrent)
  } finally {
    if (isCurrent())
      view.value =
        opened || onFailure === 'leave'
          ? { screen: 'chat' }
          : { ...opening, selection: { status: 'failed', id } }
  }
}

function onSelectHistory(id: string): Promise<void> {
  return openHistoryChat(id, 'stay')
}

function onBackFromHistory(): void {
  if (view.value.screen !== 'history') return
  if (
    sessionId === view.value.previousThreadId &&
    (view.value.selection.status === 'idle' || currentChatReady)
  )
    view.value = { screen: 'chat' }
  else if (view.value.previousThreadId === null) onNewChat('history_back')
  else void openHistoryChat(view.value.previousThreadId, 'leave')
}

function onDeleteHistory(id: string): void {
  if (
    view.value.screen === 'history' &&
    (view.value.previousThreadId === id ||
      (view.value.selection.status !== 'idle' &&
        view.value.selection.id === id))
  )
    view.value = {
      ...view.value,
      previousThreadId:
        view.value.previousThreadId === id ? null : view.value.previousThreadId,
      selection: { status: 'idle' },
    }
  emit('deleteHistory', id)
}

function onClose(): void {
  panelStore.interruptHistorySelection()
  emit('close')
}

const visibleGreeting = computed(() =>
  !entries.length && !openingChat.value && landing === null
    ? greeting
    : undefined,
)
const greetingReplacesIntro = computed(
  () =>
    visibleGreeting.value !== undefined &&
    visibleGreeting.value.variant !== 'A',
)

const composerRef = ref<InstanceType<typeof Composer>>()
const runNoticeReady = ref(false)
const { isPending: runNoticeTimerPending, start: startRunNoticeTimer } =
  useTimeoutFn(
    () => {
      runNoticeReady.value = true
    },
    500,
    {
      immediate: false,
    },
  )

function onComposerFocus(): void {
  if (runNoticeTimerPending.value || runNoticeReady.value) return
  startRunNoticeTimer()
}

function onManageSkills(): void {
  view.value = { screen: 'skills' }
}

const SKILL_TOKEN_SENTINEL = '\u0000'

function onCreateSkillWithAgent(): void {
  onNewChat('skills_create_with_agent')
  if (composerStore.hasDraft) return
  composerStore.setText(t('agent.createSkillPrompt'))
  composerStore.markSuggestedPrompt()
  composerStore.focusAtEnd()
}

function onEditSkillWithAgent(pack: SkillPack): void {
  onNewChat('skills_edit_with_agent')
  if (composerStore.hasDraft) return
  const template = t('agent.editSkillPrompt', {
    skill: SKILL_TOKEN_SENTINEL,
  })
  const offset = template.indexOf(SKILL_TOKEN_SENTINEL)
  if (offset === -1) {
    composerStore.setText(template)
  } else {
    const scope = skillsStore.scope
    const text = template.slice(0, offset) + template.slice(offset + 1)
    composerStore.setSkillScope(scope)
    composerStore.applyEditorPrompt({
      text,
      references: [
        {
          kind: 'skill',
          name: pack.name,
          description: pack.description,
          scope,
          textOffset: offset,
        },
      ],
    })
    composerStore.setInsertionPoint({
      textOffset: text.length,
      referenceIndex: 1,
    })
  }
  composerStore.markSuggestedPrompt()
  composerStore.focusAtEnd()
}

async function onBackFromSkills(): Promise<void> {
  view.value = { screen: 'chat' }
  await nextTick()
  composerRef.value?.focus()
}
const footerInert = computed(() => openingChat.value || blocked)

function addAttachment(attachment: ComposerAttachment): boolean {
  return composerRef.value?.addAttachment(attachment) ?? false
}

function updateAttachment(
  id: string,
  patch: Partial<ComposerAttachment>,
): void {
  composerRef.value?.updateAttachment(id, patch)
}

function removeAttachment(id: string): void {
  composerRef.value?.removeAttachment(id)
}

async function onGreetingPrefilled(delayMs: number): Promise<void> {
  const current = visibleGreeting.value
  await nextTick()
  if (current !== visibleGreeting.value) return
  await composerRef.value?.focusPrefill(delayMs)
}

function onComposerSend(
  text: string,
  attachments: ComposerAttachment[],
  references?: WorkflowReference[],
): void {
  if (references !== undefined) emit('send', text, attachments, references)
  else emit('send', text, attachments)
}

defineExpose({ addAttachment, updateAttachment, removeAttachment })
</script>

<template>
  <section
    class="@container flex h-full flex-col overflow-hidden bg-background text-foreground"
  >
    <PanelHeader
      :is-maximized
      @new-chat="onNewChat"
      @start-tour="emit('startTour')"
      @toggle-size="emit('toggleSize')"
      @close="onClose"
    />

    <slot name="panelNotice" />

    <template v-if="showHistory">
      <ChatHistoryScreen
        :inert="blocked"
        :groups="historyGroups"
        :loading-id="loadingHistoryId"
        :failed-id="failedHistoryId"
        class="min-h-0 flex-1"
        @back="onBackFromHistory"
        @select="onSelectHistory"
        @delete="onDeleteHistory"
        @copy-markdown="emit('copyHistory', $event)"
        @rename="(id, title) => emit('renameHistory', id, title)"
      />
    </template>

    <AgentSkillsScreen
      v-else-if="showSkills"
      data-testid="agent-skills-screen"
      :inert="blocked"
      class="min-h-0 flex-1"
      @back="onBackFromSkills"
      @create-with-agent="onCreateSkillWithAgent"
      @edit-with-agent="onEditSkillWithAgent"
    />

    <template v-else>
      <AgentPanelChatControls
        :blocked
        :session-id
        :chat-key
        :custom-title
        :entries
        @open-history="onOpenHistory"
        @rename-chat="emit('renameChat', $event)"
        @delete-chat="emit('deleteHistory', $event)"
      />

      <div :inert="blocked" class="relative min-h-0 flex-1">
        <ConversationView
          v-if="entries.length && !openingChat"
          :entries
          :conversation-id="sessionId"
          :editable-turn-id
          :answering-ask-ids
          :retry-blocked
          :paywall-presentation
          :credits-stopped="creditsExhausted"
          @edit-prompt="composerRef?.replaceDraft($event)"
          @feedback="(id, vote) => emit('feedback', id, vote)"
          @answer-ask="
            (askId, selection) => emit('answerAsk', askId, selection)
          "
          @approval-shown="
            (askId, turnId, workflowId) =>
              emit('approvalShown', askId, turnId, workflowId)
          "
          @open-workflow="
            (askId, workflowId, workflowName) =>
              emit('openWorkflow', askId, workflowId, workflowName)
          "
          @open-reference-workflow="
            (workflowId, workflowName) =>
              emit('openReferenceWorkflow', workflowId, workflowName)
          "
          @paywall-action="
            (action, surface) => emit('paywallAction', action, surface)
          "
          @retry-pending="emit('retryPending', $event)"
          @delete-pending="emit('deletePending', $event)"
          @new-chat="emit('newChat', 'new_chat_button')"
        />
        <NewChatScreen
          v-else
          :opening-workflow-name
          :landing
          :user-name
          :greeting="visibleGreeting"
          :has-selection="hasNodeSelectionModeAddition"
          @prefilled="onGreetingPrefilled"
          @insert="
            (text, prompt) => {
              composerRef?.insert(text, prompt)
            }
          "
          @retry="emit('retryLanding')"
        />
      </div>
      <slot name="instrument" />
      <footer
        data-testid="agent-panel-footer"
        :inert="footerInert"
        class="shrink-0 py-3 inert:opacity-50"
      >
        <div
          data-testid="agent-composer-stack"
          class="mx-auto flex w-full max-w-[640px] flex-col gap-4 px-4"
        >
          <AgentSyncRetryAlert
            :visible="syncRetryAvailable"
            @retry="emit('retrySync')"
          />
          <slot name="composerNotice" />
          <AgentPaywallCard
            v-if="creditsExhausted"
            data-testid="agent-credits-exhausted-paywall"
            :presentation="paywallPresentation"
            @paywall-action="emit('paywallAction', $event, 'credits_exhausted')"
          />
          <RunNoticeBanner
            :hide-intro="greetingReplacesIntro || boundToTab"
            :expanded="isMaximized"
            :workflow-name="activeTab?.name"
            :context="targetNotice"
            :generic-notice-ready="runNoticeReady"
            @show-target="emit('showTarget')"
            @new-chat="onNewChat()"
          />
          <FreeUseNotice
            v-if="freeUsePlacement === 'near-composer'"
            @notice="emit('freeUseNotice', $event)"
          />
          <AgentCostNotice v-else-if="showAgentCostNotice" />
          <TurnWaitNotice
            :visible="hasVisibleOwnLimitWait"
            :limit="visibleOwnLimit"
            @dismiss="dismissOwnLimitWait"
          />
          <AgentNpsCard :paused="turnInFlight" />
          <Composer
            ref="composerRef"
            :streaming
            :submitting
            :opening-chat
            :can-attach
            :can-open-assets
            :selection-tags
            :node-reference-disabled-reason
            :select-workflow-reference
            :available-workflows
            :editable-workflow-id
            :has-workflow-target="!workflowDetached && !targetUnavailable"
            :workflow-selecting="savingReference"
            :deriving-workflow
            :get-mention-nodes
            @focusin="onComposerFocus"
            @send="onComposerSend"
            @stop="emit('stop', $event)"
            @attach="emit('attach')"
            @attach-files="emit('attachFiles', $event)"
            @remove-attachment="emit('removeAttachment', $event)"
            @open-assets="emit('openAssets')"
            @select-nodes="emit('selectNodes')"
            @remove-tag="emit('removeTag', $event)"
            @mention-pick="emit('mentionPick', $event)"
            @request-workflow-references="emit('requestWorkflowReferences')"
            @remove-workflow-reference="emit('removeWorkflowReference', $event)"
            @open-reference-workflow="
              (workflowId, workflowName) =>
                emit('openReferenceWorkflow', workflowId, workflowName)
            "
            @manage-skills="onManageSkills"
          />
          <AgentFeedbackCaption />
        </div>
      </footer>
    </template>
  </section>
</template>
