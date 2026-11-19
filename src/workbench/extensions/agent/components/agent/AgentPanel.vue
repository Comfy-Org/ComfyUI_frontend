<script setup lang="ts">
import type { AgentAnswerRequest } from '@comfyorg/ingest-types'
import { useTimeoutFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import Menu from '@comfyorg/design-system/menu/Menu'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import type {
  AgentFreeUseNoticeMetadata,
  AgentPaywallSurface,
  AgentStopMethod
} from '@comfyorg/telemetry/types'

import type { FreeUseVariant } from '@/workbench/extensions/agent/experiments/freeUsePlacement'
import type { ActiveTab } from '@/workbench/extensions/agent/types/activeTab'
import type {
  WorkflowReference,
  WorkflowReferenceMetadata,
  WorkflowReferenceOption
} from '@/workbench/extensions/agent/types/workflowReference'
import type { TurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { SelectedNode } from '@/workbench/extensions/agent/composables/agent/useCanvasSelection'
import { DEFAULT_AGENT_PAYWALL_PRESENTATION } from '@/workbench/extensions/agent/services/agent/agentPaywallPresentation'
import type {
  AgentPaywallAction,
  AgentPaywallPresentation
} from '@/workbench/extensions/agent/services/agent/agentPaywallPresentation'
import type { FollowLanding } from '@/workbench/extensions/agent/composables/agent/useAgentWorkflowChatFollow'
import type { ConversationEntry } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import type { HistoryGroups } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type { AgentPanelView } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { deriveSessionTitle } from '@/workbench/extensions/agent/utils/sessionTitle'

import AgentFeedbackCaption from './AgentFeedbackCaption.vue'
import AgentSyncRetryAlert from './AgentSyncRetryAlert.vue'
import ChatHistoryScreen from './ChatHistoryScreen.vue'
import Composer from './Composer.vue'
import ConversationView from './ConversationView.vue'
import FreeUseNotice from './FreeUseNotice.vue'
import NewChatScreen from './NewChatScreen.vue'
import PanelHeader from './PanelHeader.vue'
import RunNoticeBanner from './RunNoticeBanner.vue'
import WorkflowSelectorChip from './composer/WorkflowSelectorChip.vue'
import AgentPaywallCard from './message/AgentPaywallCard.vue'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import {
  chatsIn,
  focusRequest,
  markSeen,
  panelChat as anyPanelChat,
  panelChatId,
  options as protoOptions,
  scopeOf,
  showsPinsControl
} from '@/workbench/extensions/agent/proto/des1270'
import CanvasAgentHistoryMenu from '@/components/proto/des1270/CanvasAgentHistoryMenu.vue'
import { useChatSearch } from '@/workbench/extensions/agent/composables/agent/useChatSearch'
import ChatSearchButton from './ChatSearchButton.vue'
import ChatSearchField from './ChatSearchField.vue'
import {
  canvasChatMeta,
  historyRows
} from '@/components/proto/des1270/chatHistoryMenu'
import CanvasAgentPinsToggle from '@/components/proto/des1270/CanvasAgentPinsToggle.vue'
import { usePanelChatSend } from '@/components/proto/des1270/usePanelChatSend'
import type { CanvasChat } from '@/workbench/extensions/agent/proto/des1270'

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
  editableWorkflowId,
  activeTab = null,
  workflowTabs = [],
  visibleTabPath = null,
  followsVisibleWorkflow = false,
  selectingTabPath = null,
  selectTab = async () => false,
  workflowDetached = false,
  targetUnavailable = false,
  canvasEmptyAfterTurn = false,
  getMentionNodes = () => [],
  paywallPresentation = DEFAULT_AGENT_PAYWALL_PRESENTATION,
  creditsExhausted = false,
  sessionId = null,
  currentChatReady = false,
  customTitle,
  openingWorkflowName,
  landing = null,
  historyGroups,
  selectHistory = async () => false,
  editableTurnId = null,
  answeringAskIds = new Set<string>(),
  freeUsePlacement = 'control',
  syncRetryAvailable = false,
  blocked = false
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
    workflow: WorkflowReferenceOption
  ) => Promise<WorkflowReferenceMetadata | undefined>
  savingReference?: boolean
  editableWorkflowId?: string
  activeTab?: ActiveTab | null
  workflowTabs?: ActiveTab[]
  visibleTabPath?: string | null
  followsVisibleWorkflow?: boolean
  selectingTabPath?: string | null
  selectTab?: (path: string) => Promise<boolean>
  workflowDetached?: boolean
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
  currentChatReady?: boolean
  customTitle?: string
  openingWorkflowName?: string
  landing?: FollowLanding | null
  historyGroups: HistoryGroups
  selectHistory?: (id: string, isCurrent: () => boolean) => Promise<boolean>
  editableTurnId?: TurnId | null
  answeringAskIds?: ReadonlySet<string>
  freeUsePlacement?: FreeUseVariant
  syncRetryAvailable?: boolean
  blocked?: boolean
}>()
const emit = defineEmits<{
  send: [
    text: string,
    attachments: ComposerAttachment[],
    workflowReferences?: WorkflowReference[]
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
  standingPaywallShown: []
  newChat: [source: 'new_chat_button' | 'history_back']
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
  openLandingChat: [id: string]
  retryLanding: []
}>()

const resumingChat = computed(() => openingWorkflowName !== undefined)
const openingChat = computed(
  () => resumingChat.value || (landing?.openingId ?? null) !== null
)

const targetNotice = computed(() => {
  if (openingChat.value) return undefined
  if (canvasEmptyAfterTurn) return 'emptyCanvas'
  if (targetUnavailable) return 'unavailable'
  if (workflowDetached || activeTab === null) return undefined
  if (visibleTabPath !== null && visibleTabPath !== activeTab.path)
    return 'mismatch'
  return undefined
})

const panelStore = useAgentPanelStore()
const { view } = storeToRefs(panelStore)
const showHistory = computed(() => view.value.screen === 'history')
const loadingHistoryId = computed(() =>
  view.value.screen === 'history' && view.value.selection.status === 'loading'
    ? view.value.selection.id
    : null
)
const failedHistoryId = computed(() =>
  view.value.screen === 'history' && view.value.selection.status === 'failed'
    ? view.value.selection.id
    : null
)
onScopeDispose(panelStore.interruptHistorySelection)

watch(
  [showHistory, () => creditsExhausted],
  ([historyVisible, exhausted]) => {
    if (!historyVisible && exhausted) emit('standingPaywallShown')
  },
  { immediate: true }
)

const workflowStore = useWorkflowStore()
const canvasScope = computed(() => scopeOf(workflowStore.activeWorkflow))
const canvasChats = computed(() => chatsIn(canvasScope.value))
const canvasSessions = computed(() =>
  [...canvasChats.value]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((chat) => ({
      id: chat.id,
      title: chat.title,
      updatedAt: chat.updatedAt,
      titleSource: 'server' as const
    }))
)
const shownLanding = computed<FollowLanding | null>(() => {
  if (protoOptions.value.chatLanding === 'off') return null
  if (landing) return landing
  if (!canvasSessions.value.length) return null
  return {
    workflowName: workflowStore.activeWorkflow?.filename ?? '',
    status: 'ready',
    chats: canvasSessions.value.slice(0, 5),
    hasMore: canvasSessions.value.length > 5,
    openingId: null,
    failedId: null
  }
})

function onLandingSelect(id: string): void {
  if (canvasChats.value.some((chat) => chat.id === id)) void onSelectHistory(id)
  else emit('openLandingChat', id)
}
const panelChat = computed(() =>
  anyPanelChat.value?.scope === canvasScope.value
    ? anyPanelChat.value
    : undefined
)

function onNewChat(
  source: 'new_chat_button' | 'history_back' = 'new_chat_button'
): void {
  panelChatId.value = null
  view.value = { screen: 'chat' }
  emit('newChat', source)
}
function onOpenHistory(): void {
  view.value = {
    screen: 'history',
    previousThreadId: sessionId,
    selection: { status: 'idle' }
  }
  emit('openHistory')
}
async function openHistoryChat(
  id: string,
  onFailure: 'stay' | 'leave'
): Promise<void> {
  if (view.value.screen !== 'history' || loadingHistoryId.value === id) return
  const opening: AgentPanelView = {
    ...view.value,
    selection: { status: 'loading', id }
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

async function onSelectHistory(id: string): Promise<void> {
  const canvasChat = canvasChats.value.find((chat) => chat.id === id)
  if (canvasChat) {
    panelChatId.value = id
    focusRequest.value = canvasChat.nodeIds
    view.value = { screen: 'chat' }
    return
  }
  panelChatId.value = null
  return openHistoryChat(id, 'stay')
}

const historyAsMenu = computed(() => protoOptions.value.chatHistory === 'menu')
const historyMenuRows = computed(() =>
  historyRows(shownHistoryGroups.value, canvasRowMeta)
)

function onSelectFromMenu(id: string): void {
  view.value = {
    screen: 'history',
    previousThreadId: sessionId,
    selection: { status: 'idle' }
  }
  void onSelectHistory(id)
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
      selection: { status: 'idle' }
    }
  emit('deleteHistory', id)
}

const chatMenuItems = computed<MenuItem[]>(() => [
  {
    label: t('g.rename'),
    icon: 'icon-[lucide--pencil]',
    command: startRename
  },
  { separator: true },
  {
    label: t('g.delete'),
    icon: 'icon-[lucide--trash-2]',
    variant: 'destructive',
    command: onDeleteChat
  }
])

function onClose(): void {
  panelStore.interruptHistorySelection()
  emit('close')
}

const composerRef = ref<InstanceType<typeof Composer>>()
const runNoticeReady = ref(false)
const { isPending: runNoticeTimerPending, start: startRunNoticeTimer } =
  useTimeoutFn(
    () => {
      runNoticeReady.value = true
    },
    500,
    {
      immediate: false
    }
  )
const workflowSelectorRef = ref<InstanceType<typeof WorkflowSelectorChip>>()

function onComposerFocus(): void {
  if (runNoticeTimerPending.value || runNoticeReady.value) return
  startRunNoticeTimer()
}

function onWorkflowTargetRequired(): void {
  workflowSelectorRef.value?.openPicker()
}

const { t } = useI18n()

function canvasEntries(chat: CanvasChat): ConversationEntry[] {
  const turns = chat.messages.map((message, i) =>
    message.role === 'user'
      ? {
          id: `${chat.id}-${i}`,
          role: 'user',
          text: message.text,
          tags: message.nodeTitles ?? (i === 0 ? chat.nodeTitles : undefined)
        }
      : {
          id: `${chat.id}-${i}`,
          role: 'assistant',
          parts: [
            {
              type: 'text',
              text: [message.text, ...(message.choices ?? [])].join('\n\n- '),
              state: 'done'
            }
          ],
          streaming: false,
          thinking: false
        }
  )
  const working =
    chat.status === 'working'
      ? [
          {
            id: `${chat.id}-working`,
            role: 'assistant',
            parts: [],
            streaming: true,
            thinking: true
          }
        ]
      : []
  return [...turns, ...working] as unknown as ConversationEntry[]
}

const shownEntries = computed(() =>
  panelChat.value ? canvasEntries(panelChat.value) : entries
)

const onHybridLanding = computed(
  () =>
    protoOptions.value.chatLanding === 'hybrid' &&
    shownLanding.value !== null &&
    !showHistory.value &&
    !shownEntries.value.length &&
    !resumingChat.value
)
const landingChatCount = computed(() => {
  if (!landing) return String(canvasSessions.value.length)
  return landing.hasMore
    ? `${landing.chats.length}+`
    : String(landing.chats.length)
})
const {
  searching: landingSearching,
  query: landingQuery,
  toggle: toggleLandingSearch,
  close: closeLandingSearch
} = useChatSearch()
watch(onHybridLanding, (shown) => {
  if (!shown) closeLandingSearch()
})

watch(
  () => panelChat.value?.status,
  (status) => {
    if (status === 'done' && panelChat.value) markSeen(panelChat.value.id)
  }
)

const shownHistoryGroups = computed<HistoryGroups>(() => ({
  ...historyGroups,
  today: [...canvasSessions.value, ...historyGroups.today]
}))

function canvasRowMeta(id: string) {
  const chat = canvasChats.value.find((c) => c.id === id)
  if (!chat) return undefined
  return canvasChatMeta(chat, {
    workflow: t('agent.canvas.targetWorkflow'),
    removed: (name) => t('agent.canvas.nodeRemovedName', { name })
  })
}

const sessionTitle = computed(
  () => panelChat.value?.title || customTitle || deriveSessionTitle(entries)
)
const displayTitle = computed(
  () => sessionTitle.value || t('agent.newChatTitle')
)

const renaming = ref(false)
const renameDraft = ref('')
const renameInput = ref<InstanceType<typeof Input>>()
const titleButton = ref<InstanceType<typeof Button>>()

async function startRename(): Promise<void> {
  renameDraft.value = sessionTitle.value ?? ''
  renaming.value = true
  await nextTick()
  renameInput.value?.focus()
  renameInput.value?.select()
}

async function exitRename(): Promise<void> {
  renaming.value = false
  await nextTick()
  const button: unknown = titleButton.value?.$el
  if (button instanceof HTMLButtonElement) button.focus()
}

function onRenameKeydown(event: KeyboardEvent): void {
  // A CJK composition confirms and cancels with these same keys.
  if (event.isComposing) return
  if (event.key === 'Enter') {
    event.preventDefault()
    commitRename()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    void exitRename()
  }
}

function commitRename(): void {
  if (!renaming.value) return
  void exitRename()
  const title = renameDraft.value.trim()
  if (title !== '' && title !== sessionTitle.value) emit('renameChat', title)
}

function onDeleteChat(): void {
  if (sessionId !== null) emit('deleteHistory', sessionId)
}

function addAttachment(attachment: ComposerAttachment): boolean {
  return composerRef.value?.addAttachment(attachment) ?? false
}

function updateAttachment(
  id: string,
  patch: Partial<ComposerAttachment>
): void {
  composerRef.value?.updateAttachment(id, patch)
}

function removeAttachment(id: string): void {
  composerRef.value?.removeAttachment(id)
}

const { sendInPanelChat } = usePanelChatSend()

function onComposerSend(
  text: string,
  attachments: ComposerAttachment[],
  references?: WorkflowReference[]
): void {
  if (
    sendInPanelChat(text, onHybridLanding.value ? canvasScope.value : undefined)
  )
    return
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
      :already-new-chat="onHybridLanding"
      @new-chat="onNewChat"
      @start-tour="emit('startTour')"
      @toggle-size="emit('toggleSize')"
      @close="onClose"
    />

    <slot name="panelNotice" />

    <FreeUseNotice
      v-if="!showHistory && freeUsePlacement === 'top-banner'"
      :inert="blocked"
      placement="top-banner"
      @notice="emit('freeUseNotice', $event)"
    />

    <template v-if="showHistory">
      <ChatHistoryScreen
        :inert="blocked"
        :groups="shownHistoryGroups"
        :row-meta="canvasRowMeta"
        :tiles="protoOptions.historyTiles === 'tiles'"
        :loading-id="loadingHistoryId"
        :failed-id="failedHistoryId"
        class="min-h-0 flex-1"
        @back="onBackFromHistory"
        @select="onSelectHistory"
        @delete="onDeleteHistory"
        @copy-markdown="emit('copyHistory', $event)"
        @rename="(id, title) => emit('renameHistory', id, title)"
      >
        <template v-if="showsPinsControl('history')" #actions>
          <CanvasAgentPinsToggle />
        </template>
      </ChatHistoryScreen>
    </template>

    <template v-else>
      <div
        data-testid="agent-panel-chat-controls"
        :inert="blocked"
        class="flex h-10 shrink-0 items-center px-2"
      >
        <CanvasAgentHistoryMenu
          v-if="historyAsMenu"
          :rows="historyMenuRows"
          :current-id="panelChatId ?? sessionId"
          :show-pins-toggle="showsPinsControl('history')"
          :tiles="protoOptions.historyTiles === 'tiles'"
          @select="onSelectFromMenu"
        >
          <Button
            id="agent-chat-history"
            :tooltip="t('agent.showChatHistory')"
            tooltip-side="right"
            type="button"
            variant="muted-textonly"
            size="icon-sm"
            :aria-label="t('agent.showChatHistory')"
            class="size-6 shrink-0 data-coach-hover:bg-accent data-[state=open]:bg-secondary"
          >
            <i aria-hidden="true" class="icon-[lucide--history]" />
          </Button>
        </CanvasAgentHistoryMenu>
        <Button
          v-else
          id="agent-chat-history"
          :tooltip="t('agent.showChatHistory')"
          tooltip-side="right"
          type="button"
          variant="muted-textonly"
          size="icon-sm"
          :aria-label="t('agent.showChatHistory')"
          class="size-6 shrink-0 data-coach-hover:bg-accent"
          @click="onOpenHistory"
        >
          <i aria-hidden="true" class="icon-[lucide--history]" />
        </Button>
        <template v-if="onHybridLanding">
          <h2
            data-testid="agent-landing-heading"
            class="m-0 min-w-0 flex-1 truncate px-2 text-xs font-normal text-muted-foreground"
          >
            {{
              t('agent.chatTile.headingCount', {
                workflowName: shownLanding?.workflowName ?? '',
                count: landingChatCount
              })
            }}
          </h2>
          <ChatSearchButton
            :pressed="landingSearching"
            @toggle="toggleLandingSearch"
          />
        </template>
        <template v-else-if="renaming">
          <Input
            ref="renameInput"
            v-model="renameDraft"
            type="text"
            :aria-label="t('g.rename')"
            class="h-6 flex-1 px-2 py-1 text-xs"
            @keydown="onRenameKeydown"
            @blur="commitRename"
          />
        </template>
        <div
          v-else
          role="group"
          :aria-label="t('agent.chatOptions')"
          class="flex w-fit max-w-full min-w-0 items-center"
        >
          <Button
            ref="titleButton"
            type="button"
            variant="muted-textonly"
            size="sm"
            class="min-w-0 justify-start text-left"
            @click="startRename"
          >
            <span class="min-w-0 truncate">{{ displayTitle }}</span>
          </Button>
          <Menu
            v-if="sessionId"
            :items="chatMenuItems"
            side="bottom"
            align="start"
            :side-offset="4"
            class="agent-scope"
          >
            <template #trigger>
              <Button
                :tooltip="t('agent.chatOptions')"
                tooltip-side="bottom"
                variant="muted-textonly"
                size="icon-sm"
                :aria-label="t('agent.chatOptions')"
                class="size-6 shrink-0"
              >
                <i
                  aria-hidden="true"
                  class="icon-[lucide--chevron-down] size-3"
                />
              </Button>
            </template>
          </Menu>
        </div>
      </div>

      <div
        v-if="onHybridLanding && landingSearching"
        class="shrink-0 px-4 pb-1"
      >
        <ChatSearchField v-model="landingQuery" @close="closeLandingSearch" />
      </div>

      <div :inert="blocked" class="relative min-h-0 flex-1">
        <ConversationView
          v-if="shownEntries.length && !resumingChat"
          :entries="shownEntries"
          :conversation-id="sessionId"
          :editable-turn-id
          :answering-ask-ids
          :paywall-presentation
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
        />
        <NewChatScreen
          v-else
          :opening-workflow-name
          :landing="shownLanding"
          :hybrid="protoOptions.chatLanding === 'hybrid'"
          :chats="landing ? undefined : canvasSessions"
          :row-meta="canvasRowMeta"
          :query="landingQuery"
          :user-name
          :has-selection="hasNodeSelectionModeAddition"
          @insert="
            (text, prompt) => {
              composerRef?.insert(text, prompt)
            }
          "
          @select-chat="onLandingSelect"
          @retry="emit('retryLanding')"
          @show-all="onOpenHistory"
        />
      </div>
      <slot name="instrument" />
      <footer
        data-testid="agent-panel-footer"
        :inert="openingChat || blocked"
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
            :expanded="isMaximized"
            :workflow-name="workflowDetached ? undefined : activeTab?.name"
            :follows-visible-workflow
            :context="targetNotice"
            :generic-notice-ready="runNoticeReady"
            @show-target="emit('showTarget')"
          />
          <FreeUseNotice
            v-if="freeUsePlacement === 'near-composer'"
            placement="near-composer"
            @notice="emit('freeUseNotice', $event)"
          />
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
            :has-workflow-target="!workflowDetached"
            :workflow-selecting="selectingTabPath !== null || savingReference"
            :get-mention-nodes
            :placeholder="onHybridLanding ? t('agent.startNewChat') : undefined"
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
            @workflow-target-required="onWorkflowTargetRequired"
          >
            <template
              v-if="
                !onHybridLanding ||
                workflowDetached ||
                selectingTabPath !== null
              "
              #header
            >
              <WorkflowSelectorChip
                ref="workflowSelectorRef"
                :active-tab
                :tabs="workflowTabs"
                :visible-tab-path
                :selecting-tab-path
                :select-tab
                :detached="workflowDetached"
                :disabled="streaming || submitting || savingReference"
              />
            </template>
            <template #aboveInput>
              <FreeUseNotice
                v-if="freeUsePlacement === 'above-input'"
                placement="above-input"
                @notice="emit('freeUseNotice', $event)"
              />
            </template>
            <template #insideInput>
              <FreeUseNotice
                v-if="freeUsePlacement === 'inside-input'"
                placement="inside-input"
                @notice="emit('freeUseNotice', $event)"
              />
            </template>
          </Composer>
          <AgentFeedbackCaption />
        </div>
      </footer>
    </template>
  </section>
</template>
