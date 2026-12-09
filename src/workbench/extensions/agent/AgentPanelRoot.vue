<script setup lang="ts">
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import type { AgentErrorReportProducer } from '@/platform/workflowErrors/askAgentPort'
import type { AgentNodeAsk } from '@/workbench/extensions/agent/types/agentNodeAsk'
import {
  entryPointAskDistribution,
  entryPointAskKey
} from '@/workbench/extensions/agent/utils/agentEntryPoints'
import { commitPendingCanvasPlacement } from '@/workbench/extensions/agent/utils/commitPendingCanvasPlacement'
import './agentPanel.css'
import type { AgentGreetingAssignment } from './types/proactiveGreeting'
import { useProactiveGreeting } from './composables/agent/useProactiveGreeting'
import { resolveProactiveGreetingCopyLocale } from './utils/proactiveGreetingCopy'

import type { AgentAnswerRequest } from '@comfyorg/ingest-types'
import { until, useClipboard, useEventListener } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowRef,
  toRaw,
  watch
} from 'vue'
import { v4 as uuidv4 } from 'uuid'
import { useI18n } from 'vue-i18n'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'

import {
  buildErrorReportFile,
  produceErrorReport
} from '@/workbench/extensions/agent/utils/errorReportAttachment'
import type {
  AgentErrorMetadata,
  AgentMessageSentMetadata,
  AgentPaywallSurface,
  AgentRunApprovalDecision,
  AgentStopMethod
} from '@comfyorg/telemetry/types'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useDialogStore } from '@/stores/dialogStore'
import { hasUnsyncedHumanOps } from '@/workbench/extensions/agent/crdt/unsyncedHumanOps'
import {
  formatWorkflowSyncErrorDetail,
  workflowSyncErrorTelemetryCode
} from '@/workbench/extensions/agent/crdt/workflowSyncErrorDetail'
import {
  readWorkflowDraftLineage,
  useWorkflowService,
  writeWorkflowDraftLineage
} from '@/platform/workflow/core/services/workflowService'
import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { onGraphIntent } from '@/lib/litegraph/src/graphIntents'
import { useAppMode } from '@/composables/useAppMode'
import { MIME_ASSET_INFO } from '@/platform/assets/constants/assetDrag'
import { getDroppedAsset } from '@/platform/assets/integration/assetDrop'
import { findServerPreviewUrl } from '@/platform/assets/utils/assetPreviewUtil'
import type { DroppedAsset } from '@/platform/assets/integration/assetDrop'
import { fetchDroppedFile } from '@/utils/eventUtils'
import { isHdrImageFilename } from '@comfyorg/shared-frontend-utils/formatUtil'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import {
  AGENT_ATTACH_ACCEPT,
  agentAttachRefVerdict,
  agentAttachVerdict,
  isValidAgentAttachment
} from './utils/attachableFiles'
import type { AgentAttachVerdict } from './utils/attachableFiles'
import { getNodeByLocatorId } from '@/utils/graphTraversalUtil'
// oxlint-disable-next-line comfy/no-restricted-paths
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
// The composition root injects the renderer-owned layout port; follower core
// stays independent of renderer and LiteGraph runtime values.
// oxlint-disable-next-line comfy/no-restricted-paths
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'

import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { blankGraph } from '@/scripts/defaultGraph'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useExecutionStore } from '@/stores/executionStore'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import { isNonNullish } from '@/utils/typeGuardUtil'
import { useWorkflowTabActivityStore } from '@/stores/workflowTabActivityStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import { isLGraphNode } from '@/utils/litegraphUtil'
import { createToastId } from '@/types/toastId'
import type { ToastId } from '@/types/toastId'
import { useToast } from '@/components/ui/toast/toastStore'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { isCloud } from '@/platform/distribution/types'
import {
  requiresHostProactiveGreetingAdmission,
  supportsHostProactiveGreeting
} from '@/platform/telemetry/hostProactiveGreeting'
import {
  enrollHostProactiveGreeting,
  trackHostProactiveGreetingMessage
} from '@/platform/telemetry/providers/host/HostTelemetrySink'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { parseNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useAccountPreconditionDialog } from '@/platform/billing/subscription/composables/useAccountPreconditionDialog'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { usePlanCreditLine } from '@/platform/billing/composables/useTopUpPlanCreditCopy'
import { useOnboardingTourStore } from '@/platform/onboarding/onboardingTourStore'
import { useWorkspaceUI } from '@/platform/workspace/composables/useWorkspaceUI'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import {
  adoptSharedOnboardingFlag,
  hasSeenCoach,
  resetCoach,
  scopedOnboardingKey,
  trackCoachDeferral
} from './composables/agent/useOnboarding'

import { useFreeUsePlacement } from './experiments/freeUsePlacement'
import AgentPanel from './components/agent/AgentPanel.vue'
import AgentCreditTransitionNotice from './components/agent/AgentCreditTransitionNotice.vue'
import AgentErrorReportUnavailableNotice from './components/agent/AgentErrorReportUnavailableNotice.vue'
import AgentLowAllowanceNotice from './components/agent/AgentLowAllowanceNotice.vue'
import {
  AGENT_LOW_ALLOWANCE_CENTS,
  isAgentAllowanceLow
} from './agentLowAllowance'
import AgentHostFenceNotice from './components/agent/AgentHostFenceNotice.vue'
import {
  agentBoundWorkflowActiveKey,
  agentBoundWorkflowIdKey
} from './components/agent/agentBoundWorkflowId'
import AgentGraphActivityBar from './components/AgentGraphActivityBar.vue'
import OnboardingCoach from './components/agent/OnboardingCoach.vue'
import {
  MAX_ATTACHMENT_BYTES,
  MAX_TURN_ATTACHMENTS,
  useAttachment
} from './composables/agent/useAttachment'
import type { ActiveTab } from './types/activeTab'
import type { SelectedNode } from './composables/agent/useCanvasSelection'
import type { ComposerAttachment } from './types/composerAttachment'
import type {
  WorkflowReference,
  WorkflowReferenceMetadata,
  WorkflowReferenceOption
} from './types/workflowReference'
import {
  nodeAddressScope,
  selectedNodeKey,
  useCanvasSelection
} from './composables/agent/useCanvasSelection'
import type {
  AgentActiveTabData,
  AgentWsEvent,
  TurnId
} from './schemas/agentApiSchema'
import { toTurnId } from './schemas/agentApiSchema'
import type {
  ConversationEntry,
  PendingSendFailure,
  TurnTab
} from './stores/agent/agentConversationStore'
import { useAgentConversationStore } from './stores/agent/agentConversationStore'
import { useAgentModelSelectionStore } from './stores/agent/agentModelSelectionStore'
import { normalizeModelThreadId } from './stores/agent/modelSelectionState'
import { useAgentRunModeStore } from './stores/agent/agentRunModeStore'
import type {
  OffscreenBlankSendFailure,
  TurnOrigin,
  WorkflowTurnContext
} from './composables/agent/useAgentSession'
import { useAgentTabSignals } from './composables/agent/useAgentTabSignals'
import type { CoachStep } from './composables/agent/useOnboarding'
import { useBillingIdentity } from './composables/useBillingIdentity'
import { useAgentConsent } from './composables/agent/useAgentConsent'
import { useAgentWorkflowResolver } from './composables/agent/useAgentWorkflowResolver'
import { useAgentWorkflowSelection } from './composables/agent/useAgentWorkflowSelection'
import {
  isRetryableRequestFailure,
  trackAgentError,
  useAgentSession
} from './composables/agent/useAgentSession'
import type {
  DraftSendOutcome,
  SubmissionMeta
} from './composables/agent/useAgentDraftSubmission'
import {
  pendingAssetOwnerKey,
  useAgentDraftSubmission
} from './composables/agent/useAgentDraftSubmission'
import { promptSkillCount } from './utils/composerPrompt'
import { useAgentPromptQueue } from './composables/agent/useAgentPromptQueue'
import { useAutoModeRunApprovals } from './composables/agent/useAutoModeRunApprovals'
import { useAgentPromptQueueStore } from './stores/agent/agentPromptQueueStore'
import { queuedNodesFor } from './stores/agent/promptQueueState'
import { useAgentSendGates } from './composables/agent/useAgentSendGates'
import { useAgentWorkflowTabBindingStore } from './stores/agent/agentWorkflowTabBindingStore'
import {
  agentRequestFailureFingerprint,
  describeAgentRequestFailure
} from './services/agent/agentRequestFailure'
import {
  createAgentRestClient,
  isLoopbackOnlyRefusal
} from './services/agent/agentRestClient'
import { useAgentChatDeletion } from './composables/agent/useAgentChatDeletion'
import { useAgentChatHistoryRefresh } from './composables/agent/useAgentChatHistoryRefresh'
import {
  draftKeyForOrigin,
  useAgentChatDrafts
} from './composables/agent/useAgentChatDrafts'
import { useAgentWorkflowChatFollow } from './composables/agent/useAgentWorkflowChatFollow'
import { useAgentGraphActivityPresentation } from './composables/agent/useAgentGraphActivityPresentation'
import { ensureSignedIn, hasAgentCredential } from './services/agent/agentAuth'
import type { DraftSnapshot } from './services/agent/agentRestClient'
import type { AgentPaywallAction } from './services/agent/agentPaywallPresentation'
import {
  DEFAULT_AGENT_PAYWALL_PRESENTATION,
  UNRESOLVED_AGENT_PAYWALL_PRESENTATION,
  resolveAgentPaywallPresentation,
  toAgentPaywallCta,
  toAgentPaywallReason,
  toAgentPaywallRemediation
} from './services/agent/agentPaywallPresentation'
import { isCreditsStopPart } from './services/agent/agentMessageParts'
import type { CanvasConfirmation } from './services/agent/agentEventTransport'
import { toolCanClaimCanvasContent } from './services/agent/agentToolClassification'
import { areAgentWorkflowIdsEquivalent } from './services/agent/agentWorkflowId'
import { desktopHostUser } from '@/platform/auth/desktopHost/desktopHostSession'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { toSocketIdentity, useAgentPageSession } from './agentPageSession'
import { useAgentChatHistoryStore } from './stores/agent/agentChatHistoryStore'
import { useAgentOpenChatsStore } from './stores/agent/agentOpenChatsStore'
import { useAgentNodeDefinitionRefreshStore } from './stores/agent/agentNodeDefinitionRefreshStore'
import { agentMessageText } from './utils/agentMessageText'
import { parseSkillReferenceText } from './utils/skillReferenceText'
import {
  deriveSessionTitle,
  withCurrentSessionTitle
} from './utils/sessionTitle'
import { useAgentComposerStore } from './stores/agent/agentComposerStore'
import { useAgentConsentStore } from './stores/agent/agentConsentStore'
import {
  isCreditTransitionNoticeShown,
  isInitialNoGrant
} from './stores/agent/creditTransitionNoticeState'
import { useAgentPanelStore } from './stores/agent/agentPanelStore'
import { useAgentPanelRenderStore } from './stores/agent/agentPanelRenderStore'
import { useAgentGraphActivityStore } from './stores/agent/agentGraphActivityStore'
import { startCrdtLog } from './crdt/crdtLog'
import type { CrdtLogLevel } from './crdt/crdtLogLevel'
import { attachAgentWriteOverwriteWatch } from './crdt/agentWriteOverwrites'
import { retainDocOpMinterForPage } from './agentPageOpMinter'
import {
  retainAgentFollowerSessionsForPage,
  useAgentCrdtFollower
} from './crdt/useAgentCrdtFollower'
import { findLast } from '@/utils/arrayUtil'

const CrdtDevPanel = defineAsyncComponent(
  () => import('./crdt/CrdtDevPanel.vue')
)

const { proactiveAssignment } = defineProps<{
  proactiveAssignment?: AgentGreetingAssignment
}>()

const { t, locale, te } = useI18n()
const toast = useToast()
let errorAttachRun = 0
const errorReportToAttach = shallowRef<{
  produce: AgentErrorReportProducer
  context: AgentErrorContext
  chipId: string
  isCurrent: () => boolean
} | null>(null)
let nodeAskScope = 0
const nodeAskQueue: AgentNodeAsk[] = []
let drainingNodeAsks = false

function invalidateNodeAsks(): void {
  nodeAskScope++
  nodeAskQueue.length = 0
}

onBeforeUnmount(() => {
  errorAttachRun++
  invalidateNodeAsks()
})
const { open: openAccountPrecondition } = useAccountPreconditionDialog()
const { workspaceRole } = useWorkspaceUI()
const {
  subscription,
  tier: subscriptionTier,
  type: billingType,
  billingStatus,
  canAccessSubscriptionFeatures,
  balance: billingBalance,
  fetchStatus: refreshBillingStatus,
  fetchStatusFresh: refreshFreshBillingStatus,
  fetchBalance: refreshBillingBalance
} = useBillingContext()
const conversationStore = useAgentConversationStore()
const history = useAgentChatHistoryStore()
const openChats = useAgentOpenChatsStore()
const { accepted: consentAccepted, identity: consentIdentity } = storeToRefs(
  useAgentConsentStore()
)
watch(
  subscription,
  (currentSubscription) => {
    if (currentSubscription?.agentHasFunds) conversationStore.resolvePaywalls()
  },
  { immediate: true }
)
const {
  canTopUp,
  canSubscribeSelfServe,
  hasResolvedCapabilities,
  isReady: capabilityReadSettled,
  snapshotAuthoritative
} = useBillingCapabilities()
const planCreditLine = usePlanCreditLine()
const paywallPresentation = computed(() => {
  if (isCloud && !hasResolvedCapabilities.value && !canTopUp.value) {
    return capabilityReadSettled.value
      ? DEFAULT_AGENT_PAYWALL_PRESENTATION
      : UNRESOLVED_AGENT_PAYWALL_PRESENTATION
  }
  return resolveAgentPaywallPresentation({
    distribution: isCloud ? 'cloud' : 'local',
    role: workspaceRole.value,
    tier: subscriptionTier.value,
    canTopUp: canTopUp.value,
    canSubscribeSelfServe: canSubscribeSelfServe.value,
    planCreditLine: planCreditLine.value
  })
})
const sidebarTabStore = useSidebarTabStore()
const { isBuilderMode } = useAppMode()

const { resolvedUserInfo, userDisplayName } = useCurrentUser()
const userName = computed(
  () => userDisplayName.value?.trim().split(/\s+/)[0] || undefined
)

onBeforeUnmount(startCrdtLog())

const rest = createAgentRestClient()

const authStore = useAuthStore()
const apiKeyAuthStore = useApiKeyAuthStore()
const teamWorkspaceStore = useTeamWorkspaceStore()
const {
  events,
  docTransport,
  onIdentityChange,
  retainIdentity,
  userId: agentUserId
} = useAgentPageSession(() =>
  toSocketIdentity(
    authStore.userId,
    apiKeyAuthStore.currentUser?.id,
    teamWorkspaceStore.activeWorkspaceId,
    desktopHostUser.value?.workspaceId
  )
)

retainIdentity({
  getIdentity: () => rest.getIdentity(),
  isRetryable: (error) => isRetryableRequestFailure(error, false),
  onFailure: (error) =>
    reportError(error, {
      surface: 'agent',
      errorType: 'failure_resolving_agent_identity',
      level: 'warning'
    })
})
function onPaywallAction(
  action: AgentPaywallAction,
  surface: AgentPaywallSurface
): void {
  useTelemetry()?.trackAgentPaywallCtaClicked({
    cta: toAgentPaywallCta(action),
    surface
  })
  if (action === 'addCredits') {
    if (canTopUp.value) {
      useTelemetry()?.trackAddApiCreditButtonClicked({
        source: 'agent_paywall'
      })
    }
    openAccountPrecondition('credits', { source: 'agent_paywall' })
    return
  }
  useTelemetry()?.trackSubscription('subscribe_clicked', {
    current_tier: subscriptionTier.value?.toLowerCase(),
    reason: 'agent_paywall'
  })
  openAccountPrecondition('subscription', { source: 'agent_paywall' })
}

const { messages: conversationMessages, entries: conversationEntries } =
  storeToRefs(conversationStore)
watch(
  () =>
    // Gated on the read having *settled*, which includes settling as
    // unavailable. `snapshotAuthoritative` is narrower — it excludes that
    // outage state — and gating on it stranded those sessions: the paywall
    // still renders, an owner still gets the fallback Add credits CTA, and its
    // click is still reported, so the funnel saw CTAs with no impression.
    capabilityReadSettled.value
      ? [
          ...conversationMessages.value
            .filter((message) => message.parts.some(isCreditsStopPart))
            .map((message) => ({
              id: message.id,
              surface: message.parts.some((part) => part.type === 'paywall')
                ? ('refused_send' as const)
                : ('credits_exhausted' as const)
            })),
          ...conversationEntries.value.flatMap((entry) =>
            entry.role === 'user' &&
            entry.pending?.status === 'failed' &&
            entry.pending.failure?.kind === 'paywall' &&
            !entry.pending.paywallResolved
              ? [{ id: entry.id, surface: 'refused_send' as const }]
              : []
          )
        ]
      : [],
  (creditsStops) => {
    const telemetry = useTelemetry()
    if (!telemetry) return
    for (const { id, surface } of creditsStops) {
      if (!conversationStore.claimPaywallImpression(id)) continue
      telemetry.trackAgentPaywallShown({
        // An unavailable read leaves `canTopUp` guessing true for an owner, so
        // the presentation would name a confident reason drawn from a fallback
        // rather than from capabilities. Report the impression as `unknown`.
        reason: snapshotAuthoritative.value
          ? toAgentPaywallReason(paywallPresentation.value)
          : 'unknown',
        surface
      })
    }
  },
  { immediate: true }
)

/**
 * The standing credit-exhaustion surface.
 *
 * The inline card above is reachable from exactly one moment: a turn POST that
 * came back 402/`no_funds` (`recordSendError` -> `recordPaywall`). Every other
 * way a user meets the ceiling — including a refusal inside a server-side LLM
 * hop that the browser cannot observe — needs a durable upgrade path.
 *
 * So this reads the funds signal the client already holds rather than waiting
 * for a refusal to carry it. It is deliberately the symmetric half of the
 * `hasFunds` watch above, which already clears paywalls when funds return.
 *
 * Consolidated cloud billing only: legacy balance loading currently collapses
 * unknown into false, so it cannot safely drive this surface.
 *
 * Non-blocking by construction — it renders beside the composer and disables
 * nothing.
 */
const agentHasFunds = computed(() => subscription.value?.agentHasFunds)
const agentScopedHasFunds = computed(
  () => subscription.value?.agentScopedHasFunds
)
const creditsExhausted = computed(() => {
  if (!consentAccepted.value) return false
  if (billingType.value !== 'workspace') return false
  // Same gate as the impression report above: an unsettled read cannot say
  // which presentation is right, and a card naming the wrong remediation is
  // worse than no card.
  if (!capabilityReadSettled.value) return false
  if (agentHasFunds.value !== false) return false
  if (
    billingStatus.value === 'paused' ||
    billingStatus.value === 'payment_failed'
  )
    return false
  // A standing card must offer a next step. Refusal-anchored inline cards can
  // still explain member, sales-managed, or unavailable states without a CTA.
  return ['subscribed', 'subscriptionRequired', 'local'].includes(
    paywallPresentation.value.kind
  )
})

const unresolvedPaywallPending = computed(() =>
  conversationEntries.value.some(
    (entry) =>
      (entry.role === 'assistant' &&
        entry.parts.some((part) => part.type === 'paywall')) ||
      (entry.role === 'user' &&
        entry.pending?.status === 'failed' &&
        entry.pending.failure?.kind === 'paywall' &&
        !entry.pending.paywallResolved)
  )
)

/**
 * Suppressed while the latest transcript entry is an unresolved inline card:
 * the two render the same copy. An older card may be scrolled away and must not
 * hide the standing recovery path after a later server-side refusal.
 */
const latestEntryHasPaywall = computed(() => {
  const latestEntry = conversationEntries.value.at(-1)
  if (!latestEntry) return false
  if (latestEntry.role === 'assistant')
    return latestEntry.parts.some(isCreditsStopPart)
  return (
    latestEntry.pending?.status === 'failed' &&
    latestEntry.pending.failure?.kind === 'paywall' &&
    !latestEntry.pending.paywallResolved
  )
})
const threadHasUserMessage = computed(() =>
  conversationEntries.value.some((entry) => entry.role === 'user')
)
async function sendWithFundsRecheck(
  send: (onAccepted: () => void) => Promise<boolean>
): Promise<boolean> {
  if (billingType.value !== 'workspace' || agentHasFunds.value !== false)
    return send(() => undefined)
  let recheckId: number | undefined
  let stopAdoptionWatch: (() => void) | undefined
  const settle = () => {
    if (recheckId !== undefined) agentPanelStore.finishFundsRecheck(recheckId)
  }
  let admitted = false
  let sent: boolean
  try {
    sent = await send(() => {
      admitted = true
      recheckId = agentPanelStore.beginFundsRecheck(billingIdentity.value, () =>
        stopAdoptionWatch?.()
      )
      stopAdoptionWatch = watch([subscription, billingIdentity], settle, {
        flush: 'sync'
      })
    })
  } finally {
    if (!admitted) settle()
  }
  if (!admitted) return sent
  void refreshBillingStatus().catch((error: unknown) => {
    reportError(error, {
      surface: 'agent',
      errorType: 'error_refreshing_agent_billing_status'
    })
  })
  return sent
}

const showStandingPaywall = computed(() => {
  if (!creditsExhausted.value || !threadHasUserMessage.value) return false
  if (agentPanelStore.hasPendingFundsRecheck(billingIdentity.value))
    return false
  return !latestEntryHasPaywall.value
})

const agentPanelStore = useAgentPanelStore()
const billingIdentity = useBillingIdentity()

watch(billingIdentity, () => {
  agentPanelStore.cancelFundsRechecks()
  agentPanelStore.reportedExhaustionIdentity = null
})

const showCreditTransitionNotice = computed(
  () =>
    isCreditTransitionNoticeShown(
      agentPanelStore.creditTransitionNotice,
      billingIdentity.value
    ) &&
    consentAccepted.value &&
    billingType.value === 'workspace' &&
    capabilityReadSettled.value &&
    canAccessSubscriptionFeatures.value &&
    agentScopedHasFunds.value === false &&
    agentHasFunds.value === true
)

const showAgentCostNotice = computed(
  () =>
    isInitialNoGrant(
      agentPanelStore.creditTransitionNotice,
      billingIdentity.value
    ) &&
    consentAccepted.value &&
    capabilityReadSettled.value &&
    subscription.value?.agentScopedHasFundsAuthoritative === true &&
    agentScopedHasFunds.value === false &&
    agentHasFunds.value !== undefined &&
    !unresolvedPaywallPending.value &&
    !showStandingPaywall.value
)

function onDismissCreditTransitionNotice(): void {
  if (!agentPanelStore.dismissCreditTransitionNotice(billingIdentity.value))
    return
  useTelemetry()?.trackAgentCreditTransitionNotice({ action: 'dismissed' })
}

function onCreditTransitionNoticeShown(): void {
  const telemetry = useTelemetry()
  if (!telemetry) return
  if (
    !agentPanelStore.claimCreditTransitionNoticeImpression(
      billingIdentity.value
    )
  )
    return
  telemetry.trackAgentCreditTransitionNotice({ action: 'shown' })
}

function onStandingPaywallShown(): void {
  if (
    !showStandingPaywall.value ||
    agentPanelStore.reportedExhaustionIdentity === billingIdentity.value
  )
    return
  const telemetry = useTelemetry()
  if (!telemetry) return
  agentPanelStore.reportedExhaustionIdentity = billingIdentity.value
  telemetry.trackAgentPaywallShown({
    reason: snapshotAuthoritative.value
      ? toAgentPaywallReason(paywallPresentation.value)
      : 'unknown',
    surface: 'credits_exhausted'
  })
}

const workflowStore = useWorkflowStore()
const workflowService = useWorkflowService()
const bindingStore = useAgentWorkflowTabBindingStore()
const composerStore = useAgentComposerStore()
const promptQueueStore = useAgentPromptQueueStore()
onBeforeUnmount(
  composerStore.onAssetPreviewUpdated(({ id, previewUrl }) =>
    conversationStore.updatePendingAttachmentPreview(id, previewUrl)
  ).off
)
onBeforeUnmount(
  conversationStore.onPendingSendsReconciled((clientMessageIds) => {
    for (const clientMessageId of clientMessageIds) {
      composerStore.clearPendingSendDraft(clientMessageId)
      composerStore.releaseRetainedAssets(pendingAssetOwnerKey(clientMessageId))
    }
  }).off
)
onBeforeUnmount(
  conversationStore.onTranscriptHydrated(
    ({ threadId: hydratedThreadId, userTurns }) => {
      composerStore.reconcilePendingSendDraft(hydratedThreadId, userTurns)
    }
  ).off
)
onBeforeUnmount(
  conversationStore.onBlankChatFailuresBound(
    ({ clientMessageIds, threadId: boundThreadId, acceptedTurnId }) => {
      composerStore.rebindPendingSendDrafts(
        clientMessageIds,
        boundThreadId,
        acceptedTurnId
      )
    }
  ).off
)
const { selectedWorkflow: selectedTarget } = storeToRefs(agentPanelStore)
const { dismissedSelectionSignature, enabled: agentEnabled } =
  storeToRefs(agentPanelStore)
const workflowResolver = useAgentWorkflowResolver({
  workflows: workflowStore,
  bindings: bindingStore,
  listCloudWorkflows: (options) => rest.listCloudWorkflows(options),
  getCloudWorkflow: (workflowId) => rest.getCloudWorkflow(workflowId),
  getWorkflowDraft: (workflowId) => rest.getWorkflowDraft(workflowId),
  getWorkflowContent: (workflowId) => rest.getWorkflowContent(workflowId),
  getWorkflowSidebarFile: (workflowId) =>
    rest.getWorkflowSidebarFile(workflowId)
})
const {
  refreshCloudWorkflowIds,
  refreshCloudWorkflowListing,
  cloudWorkflowListingForSend,
  forgetCloudWorkflowId,
  cloudIdFor,
  authoritativeCloudIdFor,
  nonStaleBoundCloudIdFor,
  cloudIdAmbiguous,
  persistedCloudIdFor,
  boundOrOpenWorkflowFor,
  storedWorkflowFor,
  openWorkflowFor,
  availableWorkflowReferences,
  openTabsSnapshot
} = workflowResolver
const {
  savingReferenceFor,
  rekeySavingReference,
  selectReference: selectWorkflowReference,
  restoreTarget: onWorkflowRestored,
  adoptTarget: adoptWorkflowTarget,
  requestReferences: onRequestWorkflowReferences,
  cancelSelection: cancelWorkflowSelection
} = useAgentWorkflowSelection({
  resolver: workflowResolver,
  warnWorkflowUnavailable,
  warnRestoreFailed,
  onTargetBound: (workflowId, previousWorkflowId, source) =>
    reportWorkflowBound(workflowId, previousWorkflowId, source)
})
function onSelectWorkflowReference(
  option: WorkflowReferenceOption
): Promise<WorkflowReferenceMetadata | undefined> {
  return selectWorkflowReference(option, chatDrafts.draftKey.value)
}
const tabActivity = useWorkflowTabActivityStore()
const CREATING_TAB_MIN_DURATION_MS = 500
// Opens at the template's view so the follower's first nodes land on screen.
const agentTabGraph: ComfyWorkflowJSON = {
  ...blankGraph,
  extra: { ds: { offset: [0, 0], scale: 1 } }
}

const canvasStore = useCanvasStore()
const graphActivity = useAgentGraphActivityStore()
useAgentGraphActivityPresentation({
  graph: () => canvasStore.currentGraph
})
const settingStore = useSettingStore()
const crdtLogLevel = computed({
  get: () => settingStore.get('Comfy.Agent.CrdtDebug.Level'),
  set: (level: CrdtLogLevel) => {
    const outcome = safeLocalStorage.write('Comfy.Agent.CrdtDebug.level', level)
    if (outcome.result !== 'ok') {
      reportError(outcome.error, {
        surface: 'agent',
        errorType: 'failure_saving_crdt_debug_level_mirror',
        level: 'warning'
      })
    }
    void settingStore.set('Comfy.Agent.CrdtDebug.Level', level).catch((error) =>
      reportError(error, {
        surface: 'agent',
        errorType: 'failure_saving_crdt_debug_level',
        level: 'warning'
      })
    )
  }
})
const dialogStore = useDialogStore()
// Teardown must be total. Nothing is re-thrown: an error escaping an unmount
// hook reaches Vue's logError, which re-throws outside production builds (this
// app registers no app.config.errorHandler) and aborts both the steps after it
// and the rest of unmountComponent -- stranding this panel's later releases on
// singletons that outlive it, such as the PM-1575 canvas-sync gate below.
//
// Steps are keyed rather than positional for two reasons: the key names the
// failure in telemetry, which is now the only signal that a release was
// skipped, and insertion order is the run order (no key is integer-like, so
// Object.entries order is specified). They return `undefined` rather than
// `void` so an async step -- whose rejection would escape the catch below
// while still looking contained -- fails to compile instead.
function runPanelTeardown(
  steps: Readonly<Record<string, () => undefined>>
): void {
  for (const [step, release] of Object.entries(steps)) {
    try {
      release()
    } catch (error) {
      try {
        reportError(error, {
          surface: 'agent',
          errorType: 'failure_tearing_down_agent_panel',
          tags: { step }
        })
      } catch {
        // A reporter that throws must not abort the teardown it reports on.
      }
    }
  }
}
const { withConsent } = useAgentConsent()
const workspaceStore = teamWorkspaceStore
const onboardingKey = computed(() =>
  scopedOnboardingKey(
    resolvedUserInfo.value?.id,
    workspaceStore.activeWorkspaceId
  )
)
watch(
  onboardingKey,
  (key) => {
    // Only carry the pre-consent, device-wide flag into a scope that had
    // already accepted consent when it loaded. A newly consenting scope has
    // not seen this scoped tour yet and should receive it once.
    if (key && consentAccepted.value) adoptSharedOnboardingFlag(key)
  },
  { immediate: true }
)
const { activeTour } = storeToRefs(useOnboardingTourStore())
const coachDeferredBy = computed(() =>
  canvasStore.linearMode
    ? 'app_mode'
    : activeTour.value !== null
      ? 'tour_active'
      : dialogStore.dialogStack.length > 0
        ? 'dialog_open'
        : null
)
const sendGates = useAgentSendGates(
  () => threadId.value,
  (gate) => {
    agentPanelStore.heldSendGate = gate
  }
)
watch(
  [consentAccepted, onboardingKey, coachDeferredBy],
  ([accepted, key, reason]) => {
    if (accepted && key && !hasSeenCoach(key)) trackCoachDeferral(key, reason)
  },
  { immediate: true }
)
const coachRef = ref<InstanceType<typeof OnboardingCoach>>()

function restartCoach(): void {
  // Take-the-tour stays clickable while the coach is deferred by App Mode, and
  // there is no instance to hand the transition to. Clearing the persisted flag
  // makes the replay wait for the mount instead of being dropped.
  if (coachRef.value) coachRef.value.restart()
  else if (onboardingKey.value) resetCoach(onboardingKey.value)
}

/** Host ids of the viewed subgraph instance, `[]` at the root; undefined when the instance is unknown. */
function viewedHostPath(): readonly NodeId[] | undefined {
  return canvasStore.currentGraph?.isRootGraph === false
    ? useSubgraphNavigationStore().currentHostPath
    : []
}

function nodeAddress(node: LGraphNode): string | undefined {
  const id = String(node.id)
  if (node.graph?.isRootGraph !== false) return id
  const hostPath = viewedHostPath()
  if (!hostPath || node.graph.id !== canvasStore.currentGraph?.id)
    return undefined
  return [...hostPath, id].join('/')
}

/** Undefined for an interior node whose instance cannot be determined. */
function toSelectedNode(node: LGraphNode): SelectedNode | undefined {
  const address = nodeAddress(node)
  if (address === undefined) return undefined
  return {
    id: String(node.id),
    locatorId: workflowStore.nodeToNodeLocatorId(node),
    address,
    title: node.title || node.type
  }
}

function toSelectedNodes(nodes: LGraphNode[]): SelectedNode[] {
  return nodes.map(toSelectedNode).filter(isNonNullish)
}

const canReferenceNodes = computed(
  () =>
    selectedTarget.value !== null &&
    workflowStore.activeWorkflow?.path === selectedTarget.value.path
)
const nodeReferenceDisabledReason = computed(() => {
  if (selectedTarget.value === null) return t('agent.selectWorkflowForNodes')
  if (!canReferenceNodes.value)
    return t('agent.switchWorkflowForNodes', {
      workflowName: selectedTarget.value.filename
    })
  return undefined
})

const selectedNodes = computed<SelectedNode[]>(() =>
  toSelectedNodes(canvasStore.selectedItems.filter(isLGraphNode))
)
composerStore.setNodeScope(selectedTarget.value?.instanceId ?? null)
const {
  staged: selectionTags,
  consume: consumeSelection,
  remove: removeSelectionTag,
  add: addSelectionTag,
  replace: replaceSelectionTags
} = useCanvasSelection({
  staged: computed({
    get: () => composerStore.nodes,
    set: composerStore.setNodes
  }),
  onNodesAdded: agentPanelStore.retainWorkflowTarget,
  retainWhenNotLive: true,
  selection: selectedNodes,
  enabled: () => agentEnabled.value && selectedTarget.value !== null,
  isLive: () => agentPanelStore.isOpen,
  isTracking: () => canReferenceNodes.value && canvasStore.isPickingNodes,
  scope: () => selectedTarget.value?.instanceId ?? null,
  dismissedSignature: dismissedSelectionSignature,
  retainStagedNode: (node) => {
    if (node.address !== undefined) {
      const hostPath = viewedHostPath()
      return (
        hostPath === undefined ||
        nodeAddressScope(node.address) !== hostPath.join('/')
      )
    }
    const locator = parseNodeLocatorId(node.locatorId ?? node.id)
    if (!locator) return false
    const viewedSubgraphUuid =
      canvasStore.currentGraph?.isRootGraph === false
        ? canvasStore.currentGraph.id
        : null
    return locator.subgraphUuid !== viewedSubgraphUuid
  }
})

let suppressPickTelemetry = false
let pendingPickCount = 0
function reportPlusMenuPicks(count: number): void {
  if (pendingPickCount === 0)
    queueMicrotask(() => {
      const nodeCount = pendingPickCount
      pendingPickCount = 0
      useTelemetry()?.trackAgentNodeTagged({
        source: 'plus_menu',
        node_count: nodeCount
      })
    })
  pendingPickCount += count
}
function withoutPickTelemetry(stage: () => void): void {
  suppressPickTelemetry = true
  try {
    stage()
  } finally {
    suppressPickTelemetry = false
  }
}
watch(
  selectionTags,
  (tags, previousTags) => {
    const stagedKeys = new Set(tags.map(selectedNodeKey))
    const nextKeys = new Set(
      [...composerStore.selectionModeNodeKeys].filter((key) =>
        stagedKeys.has(key)
      )
    )
    if (canvasStore.isPickingNodes) {
      const previousKeys = new Set(previousTags.map(selectedNodeKey))
      const selectedKeys = new Set(selectedNodes.value.map(selectedNodeKey))
      let pickedCount = 0
      for (const tag of tags) {
        const key = selectedNodeKey(tag)
        if (!previousKeys.has(key) && selectedKeys.has(key)) {
          nextKeys.add(key)
          pickedCount++
        }
      }
      if (pickedCount && !suppressPickTelemetry)
        reportPlusMenuPicks(pickedCount)
    }
    composerStore.setSelectionModeNodeKeys(nextKeys)
  },
  { deep: true, flush: 'sync' }
)
const hasNodeSelectionModeAddition = computed(() =>
  selectionTags.value.some((tag) =>
    composerStore.selectionModeNodeKeys.has(selectedNodeKey(tag))
  )
)

let nodeReferenceWorkflow = selectionTags.value.length
  ? selectedTarget.value
  : null

function viewedGraphNodes() {
  return (
    (
      canvasStore.currentGraph ??
      useApp().canvas?.graph ??
      useApp().rootGraphOrUndefined
    )?.nodes ?? []
  )
}

function mentionableNodes(): SelectedNode[] {
  return canReferenceNodes.value ? toSelectedNodes(viewedGraphNodes()) : []
}

watch(
  selectionTags,
  (tags) => {
    nodeReferenceWorkflow = tags.length ? selectedTarget.value : null
  },
  { deep: true, flush: 'sync' }
)

const workflowDetached = computed(() => selectedTarget.value === null)

function originWorkflow(origin?: TurnOrigin): ComfyWorkflow | undefined {
  if (origin === null) return undefined
  if (origin === undefined) return selectedTarget.value ?? undefined
  if (origin.tabInstanceId !== undefined)
    return workflowStore.openWorkflows.find(
      (workflow) => workflow.instanceId === origin.tabInstanceId
    )
  return workflowStore.openWorkflows.find(
    (workflow) => workflow.path === origin.tabPath
  )
}

function targetWorkflowTurnContext(
  origin?: TurnOrigin
): WorkflowTurnContext | undefined {
  if (origin === undefined && workflowDetached.value) return undefined
  const target = originWorkflow(origin)
  if (!target) return undefined
  const id = cloudIdFor(target)
  const pinned = {
    tabPath: target.path,
    tabInstanceId: target.instanceId,
    boundIdAtSend: bindingStore.workflowIdFor(target.path)
  }
  return id === undefined
    ? { ...pinned, canMint: target.isTemporary }
    : { id, ...pinned }
}

function serializedCanvas(target: ComfyWorkflow) {
  if (target.path === workflowStore.activeWorkflow?.path)
    target.changeTracker?.prepareForSave()
  return target.activeState
}

function targetWorkflowAmbiguous(origin?: TurnOrigin): boolean {
  if (origin === undefined && workflowDetached.value) return false
  const target = originWorkflow(origin)
  return target !== undefined && cloudIdAmbiguous(target)
}

function targetWorkflowDraft(origin?: TurnOrigin): DraftSnapshot | undefined {
  if (origin === undefined && workflowDetached.value) return undefined
  const target = originWorkflow(origin)
  if (!target) return undefined
  const documentId = cloudIdFor(target)
  if (canvasMissedDocumentFrames(documentId)) {
    if (target.activeState) reportWithheldDraft(documentId)
    return undefined
  }
  const content = serializedCanvas(target)
  if (!content) return undefined
  return { content }
}

function reportWithheldDraft(workflowId: string | undefined): void {
  const errorType = 'agent_canvas_draft_withheld_stale'
  reportError(new Error('agent canvas draft withheld: canvas may be stale'), {
    surface: 'agent',
    errorType,
    level: 'warning',
    fingerprint: [errorType],
    tags: {
      failure_kind: 'bad_state',
      feature_area: 'agent',
      operation: 'send',
      stale_cause: crdtStatus.value.canvasStaleCause ?? 'unknown',
      stale_terminal: crdtStatus.value.terminal ?? 'none',
      outcome: 'withheld'
    },
    context: { workflowId }
  })
}

function canvasMissedDocumentFrames(documentId: string | undefined): boolean {
  return (
    documentId !== undefined &&
    boundWorkflowId.value === documentId &&
    crdtStatus.value.canvasMayBeStale
  )
}

function canvasForWorkflow(workflowId: string): Record<string, unknown> | null {
  const target = boundOrOpenWorkflowFor(workflowId)
  return target ? serializedCanvas(target) : null
}

const selectedTargetTab = computed<ActiveTab | null>(() => {
  const target = selectedTarget.value
  return target
    ? {
        path: target.path,
        name: target.filename,
        isPersisted: target.isPersisted,
        modified: target.isModified
      }
    : null
})

const editableWorkflowId = computed(() => {
  const target = selectedTarget.value
  return target ? cloudIdFor(target) : undefined
})

function onWorkflowAdopted(
  workflowId: string,
  sent: WorkflowTurnContext | undefined,
  previousWorkflowId: string | null,
  adoptedThreadId?: string,
  turnId?: TurnId
): void {
  if (sent === undefined) return
  if (isUnshownResultWorkflow(workflowId, sent)) {
    openResultTab(workflowId, turnId, adoptedThreadId ?? threadId.value)
    return
  }
  const tab = originWorkflow(sent)
  if (tab === undefined) return
  const reboundTo = bindingStore.workflowIdFor(tab.path)
  if (
    reboundTo !== undefined &&
    reboundTo !== workflowId &&
    reboundTo !== sent.boundIdAtSend
  )
    return
  const tabWorkflowId = cloudIdFor(tab)
  const adoptable =
    sent.id === undefined
      ? tabWorkflowId === undefined &&
        bindingStore.tabPathFor(workflowId) === undefined &&
        storedWorkflowFor(workflowId) === null
      : sent.id === workflowId &&
        (tabWorkflowId === undefined || tabWorkflowId === workflowId) &&
        (bindingStore.tabPathFor(workflowId) ?? tab.path) === tab.path
  if (adoptable) {
    bindingStore.bind(workflowId, tab.path)
    reportWorkflowBound(
      workflowId,
      previousWorkflowId,
      sent.id === undefined ? 'minted' : 'active_tab',
      adoptedThreadId
    )
  }
}

function openResultTab(
  workflowId: string,
  turnId: TurnId | undefined,
  sendingThreadId: string | null
): void {
  if (turnId === undefined) return
  void enqueueResultTab({
    workflow_id: workflowId,
    thread_id: sendingThreadId ?? undefined,
    message_id: turnId
  })
}

function isUnshownResultWorkflow(
  workflowId: string,
  sent: WorkflowTurnContext
): boolean {
  return (
    sent.id !== undefined &&
    sent.id !== workflowId &&
    bindingStore.tabPathFor(workflowId) === undefined &&
    storedWorkflowFor(workflowId) === null
  )
}

async function onWorkflowRestoredAndBound(
  workflowId: string | undefined,
  isCurrent: () => boolean
): Promise<boolean> {
  const { ready, committedWorkflowId } = await onWorkflowRestored(
    workflowId,
    isCurrent
  )
  if (committedWorkflowId === null || !isCurrent()) return ready
  bindRestoredWorkflow(committedWorkflowId)
  return ready
}

function bindRestoredWorkflow(workflowId: string): void {
  if (hasUnsyncedHumanOps(workflowId) && !canResumeHeldWorkflow(workflowId))
    return
  if (boundWorkflowId.value !== workflowId) bindWorkflow(workflowId)
}

function adoptFollowedWorkflow(
  workflow: ComfyWorkflow,
  workflowId: string
): void {
  adoptWorkflowTarget(workflow, workflowId)
  bindRestoredWorkflow(workflowId)
}

function warnWorkflowUnavailable(): void {
  toast.warning(t('agent.targetNavigationUnavailable'), { duration: 5000 })
}

function warnRestoreFailed(): void {
  const { view } = agentPanelStore
  // A loading history row reports its own failure.
  if (view.screen === 'history' && view.selection.status === 'loading') return
  toast.warning(t('agent.targetWorkflowOpenFailed'), { duration: 5000 })
}

function trackWorkflowOpenFailure(
  uiTreatment: AgentErrorMetadata['ui_treatment']
): void {
  trackAgentError('workflow_open_failed', 'post_acceptance', uiTreatment, {
    retryable: false
  })
}

const pendingTelemetry = new Map<string, AgentMessageSentMetadata>()

function rootNodeCount(content: Record<string, unknown>): number | null {
  const { nodes } = content
  return Array.isArray(nodes) ? nodes.length : null
}

function liveCanvasNodeCount(
  target: ComfyWorkflow | null | undefined
): number | null {
  const active = workflowStore.activeWorkflow
  if (!target || target.path !== active?.path || !useApp().isGraphReady)
    return null
  return useApp().rootGraphOrUndefined?.nodes.length ?? null
}

const emptiedByEditTabIds = new Set<string>()
const localRemovalTabIds = new Set<string>()

function reportDispatchedSend(
  clientMessageId: string | undefined,
  workflowId: string | null,
  draft: DraftSnapshot | undefined
): void {
  if (clientMessageId === undefined) return
  const metadata = pendingTelemetry.get(clientMessageId)
  if (!metadata) return
  pendingTelemetry.delete(clientMessageId)
  const target = workflowId === null ? null : boundOrOpenWorkflowFor(workflowId)
  const cleared = !!target && emptiedByEditTabIds.has(target.instanceId)
  emptiedByEditTabIds.clear()
  const dispatchedMetadata = {
    ...metadata,
    workflow_id: workflowId,
    canvas_stale_cause: canvasMissedDocumentFrames(workflowId ?? undefined)
      ? crdtStatus.value.canvasStaleCause
      : null,
    canvas_node_count: draft ? rootNodeCount(draft.content) : null,
    canvas_live_node_count: liveCanvasNodeCount(target),
    canvas_cleared_since_last_send: cleared
  }
  if (!trackHostProactiveGreetingMessage(dispatchedMetadata))
    useTelemetry()?.trackAgentMessageSent(dispatchedMetadata)
}

function registerAgentRunJobOwner(event: AgentWsEvent): void {
  if (event.type !== 'agent_tool_call') return
  const { job_id: jobId, job_workflow_id: workflowId } = event.data
  if (!jobId || !workflowId) return
  const workflow = boundOrOpenWorkflowFor(workflowId)
  if (workflow) useExecutionStore().registerJobOwner(jobId, workflow)
}

const agentNodeDefinitionRefresh = useAgentNodeDefinitionRefreshStore()

function observeAgentEvent(event: AgentWsEvent): void {
  agentNodeDefinitionRefresh.observeAgentEvent(event)
  registerAgentRunJobOwner(event)
}

const pendingSendChatVersions = new Map<
  string,
  { workflowId: string | undefined; version: number }
>()

function recordSendChatVersion(
  clientMessageId: string,
  workflow: ComfyWorkflow | undefined
): void {
  const workflowId = workflow ? cloudIdFor(workflow) : undefined
  pendingSendChatVersions.set(clientMessageId, {
    workflowId,
    version: workflowId === undefined ? 0 : openChats.versionFor(workflowId)
  })
}

const modelSelectionStore = useAgentModelSelectionStore()

const {
  sendMessage,
  stopTurn,
  isSending: sessionIsSending,
  isHydrating,
  isTranscriptReady,
  newChat,
  openBlankChat: reopenBlankChat,
  start,
  stop,
  entries,
  editableTurnId,
  isStreaming,
  status,
  notices,
  threadId,
  loadThread,
  isThreadDeleted,
  forgetChat,
  discardThread,
  boundWorkflowId,
  bindWorkflow,
  reportWorkflowBound,
  answerAsk,
  answeringAskIds
} = useAgentSession({
  rest,
  events,
  modelSelection: (targetThreadId) =>
    modelSelectionStore.turnModelSelectionForThread(targetThreadId),
  onModelUnavailable: ({
    threadId: failedThreadId,
    workspaceId: failedWorkspaceId,
    modelSelection: failedModelSelection
  }) => {
    if (failedWorkspaceId !== (workspaceStore.activeWorkspaceId ?? null)) return
    if (
      normalizeModelThreadId(failedThreadId) !==
      normalizeModelThreadId(threadId.value)
    )
      return
    return modelSelectionStore.handleTurnModelUnavailable(
      failedThreadId,
      failedModelSelection
    )
  },
  onThreadStarted: (source) =>
    useTelemetry()?.trackAgentThreadStarted({ source }),
  onBlankSendAccepted: (blankChatId, acceptedThreadId) => {
    if (
      threadId.value === null &&
      conversationStore.activeBlankChatId === blankChatId
    ) {
      modelSelectionStore.adoptThread(acceptedThreadId)
    }
    chatDrafts.rekeyBlankDraft(blankChatId, acceptedThreadId)
    rekeySavingReference(
      blankChatId,
      draftKeyForOrigin({ kind: 'thread', threadId: acceptedThreadId })
    )
  },
  onBackgroundTurnAccepted: (ack, text, workflowId, sendId) => {
    if (history.isDeleted(ack.thread_id)) return
    if (workflowId !== undefined) {
      const recorded = pendingSendChatVersions.get(sendId)
      if (recorded === undefined) openChats.remember(workflowId, ack.thread_id)
      else {
        const expectedVersion =
          recorded.workflowId === workflowId ? recorded.version : 0
        openChats.rememberIfCurrent(workflowId, ack.thread_id, expectedVersion)
      }
    }
    history.rememberSession({
      id: ack.thread_id,
      title:
        deriveSessionTitle([
          { id: toTurnId(ack.message_id), role: 'user', text }
        ]) || t('agent.untitledChat'),
      updatedAt: Date.now(),
      titleSource: 'fallback',
      workflowId: ack.workflow_id
    })
    void refreshHistory('none')
  },
  onBlankTurnAccepted: (ack, blankChatId) => {
    if (history.isDeleted(ack.thread_id)) return
    const title = provisionalTitles.value.get(blankChatId)
    if (title !== undefined) {
      history.rename(ack.thread_id, title)
      provisionalTitles.value.delete(blankChatId)
    }
  },
  onOffscreenBlankSendFailed: notifyOffscreenBlankSendFailed,
  onTurnDispatched: reportDispatchedSend,
  isDeletedThread: history.isDeleted,
  onAgentEvent: observeAgentEvent,
  onThreadActivated: (id) => history.setActive(id),
  onAskResolved: forgetApproval,
  refreshCredentialDuringTurns: !isCloud,
  workspaceId: () => workspaceStore.activeWorkspaceId ?? null,
  workflow: {
    initialize: agentPanelStore.initializeTargetTracking,
    current: targetWorkflowTurnContext,
    ambiguousTarget: targetWorkflowAmbiguous,
    adopted: onWorkflowAdopted,
    liveTabPath: (sent) => originWorkflow(sent)?.path,
    restored: restoreChatWorkflow,
    prepare: async () => (await cloudWorkflowListingForSend()) === 'complete',
    disowned: forgetCloudWorkflowId,
    ownsWorkflowId: (workflowId) => storedWorkflowFor(workflowId) !== null,
    tabs: openTabsSnapshot,
    activeTab: enqueueActiveTab,
    draft: targetWorkflowDraft,
    turnTab: (origin, workflowId) => turnTabForOrigin(origin, workflowId),
    canvasSelection: (origin) => {
      if (!canReferenceNodes.value) return []
      const active = workflowStore.activeWorkflow
      const matchesActive =
        origin === undefined ||
        (origin !== null &&
          active !== null &&
          (originWorkflow(origin)?.path ?? origin.tabPath) === active.path)
      return matchesActive ? selectedNodes.value.map((node) => node.id) : []
    },
    hasTab: (origin) => originWorkflow(origin) !== undefined
  }
})

provide(
  agentBoundWorkflowIdKey,
  computed(() => boundWorkflowId.value ?? undefined)
)

function blankChatIdFor(workflow: ComfyWorkflow | null): string {
  return conversationStore.blankChatIdForTab(workflow?.instanceId ?? null)
}

const gateHoldOnCurrentChat = computed(() => {
  const held = composerStore.gateHold
  if (held === null) return false
  const pending = conversationStore.getPendingSend(held.clientMessageId)
  return (
    pending !== undefined && conversationStore.isOriginOnScreen(pending.origin)
  )
})

const isSending = computed(
  () => sessionIsSending.value || gateHoldOnCurrentChat.value
)

conversationStore.adoptInitialBlankTab(
  workflowStore.activeWorkflow?.instanceId ?? null
)
const chatDrafts = useAgentChatDrafts({
  threadId,
  activeBlankChatId: computed(() => conversationStore.activeBlankChatId)
})
const activeBlankChatTabPath = computed(() => {
  const tabKey = conversationStore.tabKeyForBlankChat(
    conversationStore.activeBlankChatId
  )
  if (tabKey === null) return workflowStore.activeWorkflow?.path ?? null
  return (
    workflowStore.openWorkflows.find((wf) => wf.instanceId === tabKey)?.path ??
    null
  )
})
const savingReferenceForCurrentDraft = computed(() =>
  savingReferenceFor(chatDrafts.draftKey.value)
)

const isBoundWorkflowActive = computed(() => {
  const bound = boundWorkflowId.value
  const active = workflowStore.activeWorkflow
  return (
    bound !== null &&
    active !== null &&
    boundOrOpenWorkflowFor(bound)?.path === active.path
  )
})

provide(agentBoundWorkflowActiveKey, isBoundWorkflowActive)

// The CRDT follower is the inbound content channel: subscribes to the
// session's bound workflow while its tab is active. Suspending the background
// subscription makes reopening pull state-vector catch-up only after the
// workflow's serialized activeState has hydrated the transient stores.
const {
  status: crdtStatus,
  debugSnapshot: crdtDebugSnapshot,
  retrySubscription,
  canResumeHeldWorkflow
} = useAgentCrdtFollower(boundWorkflowId, {
  transport: docTransport,
  userId: () => agentUserId.value,
  identityReady: () => agentUserId.value !== null,
  isTargetActive: isBoundWorkflowActive,
  // `app.isGraphReady` is a plain getter; reading `canvasStore.canvas` (set
  // right after `app.setup()`) makes the follower's graph watch fire once the
  // root graph exists.
  getGraph: () =>
    canvasStore.canvas && useApp().isGraphReady
      ? (useApp().rootGraphOrUndefined ?? null)
      : null,
  events: {
    onAppliedUpdate({ workflowId, opIds, isLive }) {
      conversationStore.notifyCanvasCaughtUp({ workflowId, opIds, isLive })
    },
    onMaterialized({ workflowId, nodeIds }) {
      const rootGraph = useApp().rootGraphOrUndefined
      if (rootGraph) {
        graphActivity.recordMaterialized(
          { workflowId, rootGraphId: toRootGraphId(rootGraph.id) },
          nodeIds,
          conversationTurnId.value
        )
        if (status.value === 'idle') graphActivity.finishTurn()
      }
    },
    onReset: graphActivity.resetWorkflow,
    onLineageConfirmed({ workflowId, lineageSeq }) {
      const path = bindingStore.tabPathFor(workflowId)
      if (path) writeWorkflowDraftLineage(path, { workflowId, lineageSeq })
    },
    onSyncError: (message, code) => {
      toast.error(t('agent.workflowSyncFailedTitle'), {
        description: formatWorkflowSyncErrorDetail(t, message, code)
      })
      trackAgentError('workflow_sync_failed', 'post_acceptance', 'toast', {
        retryable: false,
        syncErrorCode: workflowSyncErrorTelemetryCode(code)
      })
    },
    onSyncGaveUp({ reason, refusalCode }) {
      const showsRetryNotice =
        agentPanelStore.isOpen && agentPanelStore.view.screen === 'chat'
      trackAgentError(
        'workflow_sync_failed',
        'post_acceptance',
        showsRetryNotice ? 'inline_notice' : 'none',
        {
          retryable: true,
          syncErrorCode: reason,
          syncRefusalCode: refusalCode
        }
      )
    }
  },
  applierDeps: {
    getCanvas: () => useApp().canvas,
    withRemoteActor: (actor, fn) => layoutStore.withActor(actor, fn),
    viewportBounds() {
      const canvas = canvasStore.canvas
      if (!canvas || canvas.graph?.isRootGraph === false) return null
      const [x, y, width, height] = canvas.ds.visible_area
      return { x, y, width, height }
    }
  },
  canvasFor: canvasForWorkflow,
  knownLineageFor(workflowId) {
    const path = bindingStore.tabPathFor(workflowId)
    const lineage = path ? readWorkflowDraftLineage(path) : null
    return lineage?.workflowId === workflowId ? lineage.lineageSeq : null
  }
})
retainAgentFollowerSessionsForPage(docTransport)
// The bound document's serialized root graph id, independent of what is
// currently on the canvas: `beforeLoadNewGraph` persists the outgoing
// workflow's `activeState` before the shared renderer graph is rewritten, so
// this stays the bound workflow's own root id through a tab switch instead of
// tracking whichever graph the switch is loading.
function boundRootGraphId(): RootGraphId | null {
  const bound = boundWorkflowId.value
  if (bound === null) return null
  const id = boundOrOpenWorkflowFor(bound)?.activeState?.id
  return id === undefined ? null : toRootGraphId(id)
}
function visibleWorkflowIdFor(rootGraph: LGraph): string | null {
  return bindingStore.workflowIdForGraph(rootGraph) ?? null
}
const docOpMinter = retainDocOpMinterForPage(docTransport, {
  isEnabled: () => agentPanelStore.enabled,
  isTargetActive: () =>
    isBoundWorkflowActive.value && agentUserId.value !== null,
  visibleWorkflowIdFor,
  isBoundWorkflow: (workflow) => {
    const bound = boundWorkflowId.value
    return (
      bound !== null && boundOrOpenWorkflowFor(bound)?.path === workflow.path
    )
  },
  getGraph: () =>
    useApp().isGraphReady ? (useApp().rootGraphOrUndefined ?? null) : null,
  boundRootGraphId,
  tabPathForWorkflow: (workflowId) => bindingStore.tabPathFor(workflowId),
  showWaitingEdits: (tabPaths) => tabActivity.setWaitingEditPaths(tabPaths)
})
watch([() => crdtStatus.value.connected, boundWorkflowId], () =>
  docOpMinter.deliverHeldRestores()
)
const agentWriteOverwriteWatch = attachAgentWriteOverwriteWatch({
  isEnabled: () => agentPanelStore.enabled,
  isRestoringState: () =>
    workflowStore.activeWorkflow?.changeTracker?._restoringState === true
})
const { flags } = useFeatureFlags()
const isCrdtDevPanelEnabled = computed(
  () => agentPanelStore.enabled && flags.agentCrdtDebugEnabled
)
const { activeTurnId: conversationTurnId } = storeToRefs(conversationStore)

function canvasConfirmationState(workflowId?: string): CanvasConfirmation {
  const bound = boundWorkflowId.value ?? undefined
  if (bound === undefined) return 'none'
  if (
    workflowId !== undefined &&
    !areAgentWorkflowIdsEquivalent(bound, workflowId)
  )
    return 'unavailable'
  if (!isBoundWorkflowActive.value) return 'unavailable'
  const status = crdtStatus.value
  if (!status.enabled) return 'none'
  if (status.connected) return 'awaiting'
  return status.terminal === null ? 'none' : 'unavailable'
}
conversationStore.setCanvasSyncGate(
  canvasConfirmationState,
  () => crdtStatus.value.outcomes.appliedLive
)

function tabAt(path: string | undefined, status: 'guessed' | 'known'): TurnTab {
  const workflow =
    path === undefined ? undefined : workflowStore.getWorkflowByPath(path)
  return workflow
    ? { status, workflowInstanceId: workflow.instanceId }
    : { status: 'unknown' }
}

function turnTab(): TurnTab {
  if (workflowDetached.value)
    return {
      status: agentPanelStore.canRestoreWorkflow ? 'unknown' : 'none'
    }
  const bound = boundWorkflowId.value
  const context = targetWorkflowTurnContext()
  if (bound === null)
    return tabAt(
      context?.id === undefined ? undefined : context.tabPath,
      'guessed'
    )
  return tabAt(
    bindingStore.tabPathFor(bound) ??
      (context?.id === bound ? context.tabPath : undefined),
    'known'
  )
}

function turnTabForOrigin(origin?: TurnOrigin, workflowId?: string): TurnTab {
  if (origin === undefined) return turnTab()
  if (origin === null && workflowId === undefined) return { status: 'none' }
  const context = targetWorkflowTurnContext(origin)
  if (workflowId !== undefined)
    return tabAt(
      bindingStore.tabPathFor(workflowId) ??
        (context?.id === workflowId ? context.tabPath : undefined),
      'known'
    )
  return tabAt(context?.tabPath, 'guessed')
}

function adoptRestoredWorkflowTab(workflowId: string): void {
  const restored = selectedTarget.value
  const threadId = conversationStore.threadId
  if (
    restored !== null &&
    threadId !== null &&
    bindingStore.tabPathFor(workflowId) === restored.path
  ) {
    conversationStore.adoptThreadTab(threadId, restored.instanceId)
    openChats.remember(workflowId, threadId)
  }
}

async function restoreThreadWorkflow(
  workflowId: string | undefined,
  isCurrent: () => boolean
): Promise<boolean> {
  const restoring = agentPanelStore.canRestoreWorkflow
  const ready = await onWorkflowRestoredAndBound(workflowId, isCurrent)
  if (ready && restoring && workflowId !== undefined)
    adoptRestoredWorkflowTab(workflowId)
  return ready
}

conversationStore.setTurnTabResolver(turnTab)
const { clearTurnSignals } = useAgentTabSignals({ onIdentityChange })

const boundCanvasNodeCount = ref(0)
function readBoundCanvasNodeCount(): void {
  boundCanvasNodeCount.value = isBoundWorkflowActive.value
    ? (workflowStore.activeWorkflow?.activeState?.nodes?.length ?? 0)
    : 0
}
watch([boundWorkflowId, isBoundWorkflowActive], readBoundCanvasNodeCount, {
  immediate: true
})
useEventListener(
  api,
  'graphChanged',
  (event: CustomEvent<ComfyWorkflowJSON>) => {
    const count = event.detail.nodes?.length ?? 0
    const tabId = workflowStore.activeWorkflow?.instanceId
    if (tabId !== undefined) {
      if (count > 0) emptiedByEditTabIds.delete(tabId)
      else if (localRemovalTabIds.has(tabId)) emptiedByEditTabIds.add(tabId)
    }
    if (isBoundWorkflowActive.value) boundCanvasNodeCount.value = count
  }
)
onBeforeUnmount(
  onGraphIntent((event) => {
    if (event.type !== 'remove_node' && event.type !== 'clear') return
    const tabId = workflowStore.activeWorkflow?.instanceId
    if (tabId === undefined) return
    if (event.source === 'local') localRemovalTabIds.add(tabId)
    else localRemovalTabIds.delete(tabId)
  })
)

const greetingCanvasHasNodes = ref(false)
function refreshGreetingCanvas(): void {
  greetingCanvasHasNodes.value =
    (workflowStore.activeWorkflow?.activeState?.nodes?.length ?? 0) > 0
}
watch(() => workflowStore.activeWorkflow, refreshGreetingCanvas, {
  immediate: true
})
useEventListener(
  api,
  'graphChanged',
  (event: CustomEvent<ComfyWorkflowJSON>) => {
    greetingCanvasHasNodes.value = (event.detail.nodes?.length ?? 0) > 0
  }
)
const proactive = useProactiveGreeting({
  assignment: () =>
    !requiresHostProactiveGreetingAdmission() || supportsHostProactiveGreeting()
      ? proactiveAssignment
      : undefined,
  identity: () => ({
    userId: resolvedUserInfo.value?.id ?? null,
    workspaceId: teamWorkspaceStore.activeWorkspaceId ?? null
  }),
  requireLocalInstallation: !isCloud,
  active: () =>
    agentPanelStore.isOpen && agentPanelStore.view.screen === 'chat',
  canvas: () => (greetingCanvasHasNodes.value ? 'workflow' : 'empty'),
  copyLocale: (greeting) =>
    resolveProactiveGreetingCopyLocale(greeting.variant, locale.value, te),
  getUsageStatus: (options) => rest.getUsageStatus(options),
  onEnrolled: (metadata, signal) =>
    requiresHostProactiveGreetingAdmission()
      ? enrollHostProactiveGreeting(metadata, signal)
      : (useTelemetry()?.trackProactiveGreetingEnrolled(metadata, signal) ??
        false)
})

const completedTurnClaimedCanvasContent = ref(false)
function completedTurnCanClaimCanvasContent(): boolean {
  const lastParts = conversationMessages.value.at(-1)?.parts
  const lastCanvasTool = lastParts
    ? findLast(
        lastParts,
        (part) =>
          part.type === 'tool' &&
          (part.name === 'clear_canvas'
            ? part.ok === true
            : part.ok !== false && toolCanClaimCanvasContent(part.name))
      )
    : undefined
  return (
    lastCanvasTool?.type === 'tool' && lastCanvasTool.name !== 'clear_canvas'
  )
}
const canvasEmptyAfterTurn = computed(
  () =>
    completedTurnClaimedCanvasContent.value &&
    isBoundWorkflowActive.value &&
    boundCanvasNodeCount.value === 0
)

async function refreshAgentBillingAfterTurn(): Promise<void> {
  const identity = billingIdentity.value
  const hadFreeAllowance = freeUseGrantActive.value
  const statusAdopted = await refreshFreshBillingStatus?.({
    fresh: true
  }).catch((error: unknown) => {
    reportError(error, {
      surface: 'agent',
      errorType: 'error_refreshing_agent_billing_status'
    })
    return false
  })
  // When the status read fails or is superseded, use the pre-read grant to
  // decide whether to refresh the balance for this workspace.
  if (identity !== billingIdentity.value) return
  const shouldReadBalance = statusAdopted
    ? freeUseGrantActive.value && subscription.value?.hasFunds === false
    : hadFreeAllowance
  if (!shouldReadBalance) return
  await refreshBillingBalance({ fresh: true }).catch((error: unknown) => {
    reportError(error, {
      surface: 'agent',
      errorType: 'error_refreshing_agent_billing_balance'
    })
  })
}

// Adoption (onWorkflowAdopted) and tab activation (onAgentActiveTab) are the
// primary spinner setters; the non-idle branch only re-arms it after the
// stash/resume flip of a panel remount, where those setters never run.
let wasTurnActive = false
watch(
  [status, conversationTurnId],
  ([value, turnId]) => {
    const active = value !== 'idle'
    const completedTurn = wasTurnActive && !active
    if (completedTurn)
      completedTurnClaimedCanvasContent.value =
        completedTurnCanClaimCanvasContent()
    else if (active) completedTurnClaimedCanvasContent.value = false
    wasTurnActive = active
    if (active) {
      graphActivity.startTurn(turnId)
      return
    }
    if (completedTurn) {
      graphActivity.finishTurn()
      if (billingType.value === 'workspace') void refreshAgentBillingAfterTurn()
    }
  },
  { immediate: true, flush: 'sync' }
)
watch([threadId, boundWorkflowId], () => {
  completedTurnClaimedCanvasContent.value = false
})
let hasObservedModelWorkspace = false
let lastObservedModelWorkspaceId: string | null | undefined
watch(
  [threadId, () => workspaceStore.activeWorkspaceId],
  ([nextThreadId, nextWorkspaceId]) => {
    const workspaceChanged =
      hasObservedModelWorkspace &&
      nextWorkspaceId !== lastObservedModelWorkspaceId
    hasObservedModelWorkspace = true
    lastObservedModelWorkspaceId = nextWorkspaceId
    if (workspaceChanged) modelSelectionStore.reset()
    void modelSelectionStore.load(nextThreadId, {
      force: workspaceChanged
    })
  },
  { immediate: true }
)

const executionErrorStore = useExecutionErrorStore()

function surfaceAgentError(type: 'agent_api_failed', details: string): void {
  executionErrorStore.recordPromptError({
    type,
    message: t(`errorCatalog.promptErrors.${type}.desc`),
    details
  })
  executionErrorStore.showErrorOverlay()
}

let noticesSeen = 0
watch(
  () => notices.value.length,
  (length) => {
    for (const notice of notices.value.slice(noticesSeen))
      surfaceAgentError('agent_api_failed', notice.text)
    noticesSeen = length
  }
)

let activeTabGeneration = 0
let activeTabsDisposed = false
let activeTabChain: Promise<void> = Promise.resolve()

function enqueueActiveTab(data: AgentActiveTabData): Promise<boolean> {
  const generation = ++activeTabGeneration
  const chat = data.thread_id ?? threadId.value
  return chainActiveTab(data, {
    stale: () => generation !== activeTabGeneration,
    ownsSession: () => threadId.value === chat
  })
}

function enqueueResultTab(data: AgentActiveTabData): Promise<boolean> {
  const boundAtEnqueue = boundWorkflowId.value
  return chainActiveTab(data, {
    stale: () => activeTabsDisposed,
    ownsSession: () =>
      data.thread_id === threadId.value &&
      (boundWorkflowId.value === boundAtEnqueue ||
        boundWorkflowId.value === data.workflow_id)
  })
}

function chainActiveTab(
  data: AgentActiveTabData,
  lifetime: Pick<ActiveTabActivation, 'stale' | 'ownsSession'>
): Promise<boolean> {
  const turnId =
    data.message_id === undefined
      ? conversationTurnId.value
      : toTurnId(data.message_id)
  const tracking = toRaw(agentPanelStore.targetTracking)
  const takeTarget = (tab: ComfyWorkflow) => {
    if (
      tracking.mode === 'retained' &&
      data.thread_id === threadId.value &&
      toRaw(agentPanelStore.targetTracking) === tracking
    ) {
      agentPanelStore.setWorkflowTarget(tab)
      if (turnId !== null && data.thread_id !== undefined)
        conversationStore.recordThreadWorkflow(data.thread_id, data.workflow_id)
    }
  }
  const result = activeTabChain.then(() =>
    onAgentActiveTab(data, {
      ...lifetime,
      showTurnOn: (tab) => {
        if (turnId !== null)
          conversationStore.moveTurnToTab(turnId, tab.instanceId)
      },
      takeTarget
    })
  )
  activeTabChain = result.then(() => undefined)
  return result
}

async function onOpenApprovalWorkflow(
  askId: string,
  workflowId: string,
  workflowName?: string
): Promise<void> {
  const decidedAt = Date.now()
  if (await enqueueActiveTab({ workflow_id: workflowId, name: workflowName }))
    trackApprovalResolved(askId, 'open_workflow', decidedAt)
}

async function onNavigateToReferenceWorkflow(
  workflowId: string
): Promise<void> {
  try {
    let target = openWorkflowFor(workflowId)
    if (target === null) {
      await Promise.all([
        refreshCloudWorkflowIds(),
        workflowStore.syncWorkflows()
      ])
      target = storedWorkflowFor(workflowId)
    }
    if (target === null || !(await workflowService.openWorkflow(target))) {
      warnWorkflowUnavailable()
      return
    }
    bindingStore.bind(workflowId, target.path)
  } catch {
    warnWorkflowUnavailable()
  }
}

async function onShowTarget(
  isNavigationCurrent: () => boolean = () => true,
  warnOpenFailed: () => void = warnWorkflowUnavailable
): Promise<boolean> {
  const target = selectedTarget.value
  if (target === null) return false
  const isCurrent = () =>
    isNavigationCurrent() && selectedTarget.value === target
  try {
    const opened = await workflowService.openWorkflow(target, { isCurrent })
    if (!isCurrent()) return false
    if (!opened) warnOpenFailed()
    return opened
  } catch {
    if (isCurrent()) warnOpenFailed()
    return false
  }
}

function agentTabFilename(name: string | undefined): string | undefined {
  const cleaned = [
    ...(name ?? '')
      .replace(/[/\\\p{Cc}]/gu, '-')
      .replace(/\.json$/i, '')
      .trim()
      .replace(/^\.+/, '')
  ]
    .slice(0, 80)
    .join('')
    .replace(/^[\s.]+/u, '')
    .trim()
  return cleaned.length === 0 ? undefined : `${cleaned}.json`
}

const unnamedAgentTabs = new WeakMap<ComfyWorkflow, string>()

async function applyAnnouncedTabName(
  tab: ComfyWorkflow,
  name: string | undefined
): Promise<void> {
  const filename = agentTabFilename(name)
  if (filename === undefined || unnamedAgentTabs.get(toRaw(tab)) !== tab.path)
    return
  const path = ComfyWorkflow.basePath + filename
  if (!tab.isTemporary || workflowStore.getWorkflowByPath(path)) return
  try {
    if (await workflowService.renameWorkflow(tab, path))
      unnamedAgentTabs.delete(toRaw(tab))
  } catch (error) {
    reportError(error, {
      surface: 'agent',
      errorType: 'agent_workflow_tab_rename_failed'
    })
  }
}

function showAgentTab(tab: ComfyWorkflow, activate: boolean): Promise<boolean> {
  if (activate) return workflowService.openWorkflow(tab)
  workflowStore.openWorkflowsInBackground({ right: [tab.path] })
  return Promise.resolve(true)
}

interface ActiveTabActivation {
  stale: () => boolean
  ownsSession: () => boolean
  showTurnOn: (tab: ComfyWorkflow) => void
  takeTarget: (tab: ComfyWorkflow) => void
}

async function onAgentActiveTab(
  data: AgentActiveTabData,
  activation: ActiveTabActivation
): Promise<boolean> {
  const previousWorkflowId = boundWorkflowId.value
  const { stale, ownsSession } = activation
  if (stale()) return false
  try {
    const bound = boundOrOpenWorkflowFor(data.workflow_id)
    return bound
      ? await activateExistingAgentTab(
          data,
          bound,
          previousWorkflowId,
          activation
        )
      : await createAndActivateAgentTab(data, previousWorkflowId, activation)
  } catch (error) {
    if (stale()) return false
    if (ownsSession()) bindWorkflow(data.workflow_id)
    reportError(error, {
      surface: 'agent',
      errorType: 'agent_workflow_open_failed'
    })
    surfaceAgentError(
      'agent_api_failed',
      error instanceof Error ? error.message : String(error)
    )
    trackWorkflowOpenFailure('error_overlay')
    return false
  } finally {
    tabActivity.setCreating(false)
  }
}

async function activateExistingAgentTab(
  data: AgentActiveTabData,
  bound: ComfyWorkflow,
  previousWorkflowId: string | null,
  { stale, ownsSession, showTurnOn, takeTarget }: ActiveTabActivation
): Promise<boolean> {
  const opened = await showAgentTab(bound, ownsSession())
  if (stale()) return false
  if (!opened) {
    warnWorkflowUnavailable()
    trackWorkflowOpenFailure('toast')
    return false
  }
  await applyAnnouncedTabName(bound, data.name)
  if (stale()) return false
  bindingStore.bind(data.workflow_id, bound.path)
  showTurnOn(bound)
  if (ownsSession()) {
    takeTarget(bound)
    bindWorkflow(data.workflow_id)
    reportWorkflowBound(data.workflow_id, previousWorkflowId, 'active_tab')
  }
  useTelemetry()?.trackAgentWorkflowApplied({
    workflow_id: data.workflow_id,
    target: 'active_tab_switch'
  })
  return true
}

async function createAndActivateAgentTab(
  data: AgentActiveTabData,
  previousWorkflowId: string | null,
  { stale, ownsSession, showTurnOn, takeTarget }: ActiveTabActivation
): Promise<boolean> {
  const creatingStartedAt = Date.now()
  tabActivity.setCreating(true)
  const remainingCreatingTime =
    CREATING_TAB_MIN_DURATION_MS - (Date.now() - creatingStartedAt)
  if (remainingCreatingTime > 0)
    await new Promise((resolve) => setTimeout(resolve, remainingCreatingTime))
  if (stale()) return false
  const tab = workflowStore.createNewTemporary(
    agentTabFilename(data.name),
    agentTabGraph
  )
  tabActivity.setCreating(false)
  let opened: boolean
  try {
    opened = await showAgentTab(tab, ownsSession())
  } catch (error) {
    await workflowService.closeWorkflow(tab, { warnIfUnsaved: false })
    throw error
  }
  if (stale() || !opened) {
    await workflowService.closeWorkflow(tab, { warnIfUnsaved: false })
    if (!stale()) {
      warnWorkflowUnavailable()
      trackWorkflowOpenFailure('toast')
    }
    return false
  }
  if (agentTabFilename(data.name) === undefined)
    unnamedAgentTabs.set(toRaw(tab), tab.path)
  showTurnOn(tab)
  bindingStore.bind(data.workflow_id, tab.path)
  if (ownsSession()) {
    takeTarget(tab)
    bindWorkflow(data.workflow_id)
    reportWorkflowBound(data.workflow_id, previousWorkflowId, 'active_tab')
  }
  useTelemetry()?.trackAgentWorkflowApplied({
    workflow_id: data.workflow_id,
    target: 'active_tab_open'
  })
  return true
}

function onApprovalShown(
  askId: string,
  turnId: string,
  workflowId: string | null
): void {
  if (!conversationStore.recordApprovalShown(askId, turnId, Date.now())) return
  useTelemetry()?.trackAgentRunApprovalShown({
    ask_id: askId,
    turn_id: turnId,
    workflow_id: workflowId
  })
}

function trackApprovalResolved(
  askId: string,
  decision: AgentRunApprovalDecision,
  decidedAt = Date.now(),
  shownAt = conversationStore.approvalShownAt(askId),
  turnId = conversationStore.approvalTurnId(askId)
): void {
  if (shownAt === undefined || turnId === undefined) return
  if (decision !== 'open_workflow')
    conversationStore.forgetApprovalTiming(askId)
  useTelemetry()?.trackAgentRunApprovalResolved({
    ask_id: askId,
    turn_id: turnId,
    decision,
    time_to_decide_ms: Math.max(0, decidedAt - shownAt)
  })
}

function forgetApproval(askId: string): void {
  conversationStore.forgetApproval(askId)
}

async function onAnswerAsk(
  askId: string,
  answer: AgentAnswerRequest
): Promise<void> {
  const shownAt = conversationStore.approvalShownAt(askId)
  const turnId = conversationStore.approvalTurnId(askId)
  const isRunApproval = conversationStore.askKind(askId) === 'runApproval'
  const decidedAt = Date.now()
  const decision = runApprovalDecision(answer)
  if (
    await answerAsk(askId, answer, () =>
      trackRunApprovalAnswerFailure(askId, turnId, isRunApproval)
    )
  ) {
    if (decision)
      trackApprovalResolved(askId, decision, decidedAt, shownAt, turnId)
    return
  }
}

function trackRunApprovalAnswerFailure(
  askId: string,
  turnId: string | undefined,
  isRunApproval = true
): void {
  if (!isRunApproval) return
  useTelemetry()?.trackAgentRunApprovalAnswerFailed({
    ask_id: askId,
    turn_id: turnId ?? null
  })
}

function runApprovalDecision(
  answer: AgentAnswerRequest
): 'run' | 'cancel' | undefined {
  if (answer.selected.length !== 1 || answer.other_text) return undefined
  const [choice] = answer.selected
  return choice === 'run' || choice === 'cancel' ? choice : undefined
}

const runModeStore = useAgentRunModeStore()
useAutoModeRunApprovals({
  mode: () => runModeStore.mode,
  onUserSaved: runModeStore.onUserSaved,
  pendingRunApprovalAskIds: () =>
    conversationStore.pendingAskIds.filter(
      (askId) => conversationStore.askKind(askId) === 'runApproval'
    ),
  approve: (askId) => {
    const turnId = conversationStore.approvalTurnId(askId)
    conversationStore.forgetApprovalTiming(askId)
    void answerAsk(askId, { selected: ['run'] }, () =>
      trackRunApprovalAnswerFailure(askId, turnId)
    )
  }
})

void refreshCloudWorkflowIds()
onBeforeUnmount(() => {
  runPanelTeardown({
    invalidateConsentHeldSubmission: () => {
      if (
        (coachDeferredBy.value === null || !agentPanelStore.isVisible) &&
        composerStore.gateHold?.id === consentHeldSubmissionId
      ) {
        sendGates.end({
          gate: 'consent',
          outcome: 'dropped',
          reason: 'panel_closed'
        })
        const cancelled = composerStore.cancelGateHold()
        if (cancelled !== null)
          withdrawSubmission(
            cancelled.clientMessageId,
            cancelled.snapshot,
            cancelled.revision
          )
      }
    },
    detachAgentWriteOverwriteWatch: () => {
      agentWriteOverwriteWatch.detach()
    },
    exitNodeSelectionMode: canvasStore.stopNodePicking,
    stopSession: () => {
      stop()
    },
    invalidateActiveTabGeneration: () => {
      ++activeTabGeneration
      activeTabsDisposed = true
    },
    clearAgentTurnTabs: () => {
      clearTurnSignals()
    },
    resetTurnTabResolver: () => {
      conversationStore.setTurnTabResolver(() => ({ status: 'unknown' }))
    },
    clearCreatingTab: () => {
      tabActivity.setCreating(false)
    },
    resetCanvasSyncGate: () => {
      conversationStore.setCanvasSyncGate(() => 'none')
    }
  })
})

const { copy } = useClipboard({ legacy: true })

const { variant: freeUseVariant, reportNotice: onFreeUseNotice } =
  useFreeUsePlacement(isCloud)

const freeUseGrantActive = computed(
  () =>
    subscription.value?.agentScopedHasFundsAuthoritative === true &&
    subscription.value.agentScopedHasFunds === true
)

/**
 * The free Agent allowance is still drawable but below one typical turn, and
 * no shared credits back it, so the next request may be refused partway.
 */
const agentAllowanceLow = computed(
  () =>
    consentAccepted.value &&
    billingType.value === 'workspace' &&
    capabilityReadSettled.value &&
    freeUseGrantActive.value &&
    subscription.value?.hasFunds === false &&
    isAgentAllowanceLow(billingBalance.value?.agentScopedBalanceCents)
)
const showLowAllowanceNotice = computed(
  () =>
    agentAllowanceLow.value &&
    !agentPanelStore.dismissedLowAllowanceIdentities.has(
      billingIdentity.value
    ) &&
    !unresolvedPaywallPending.value &&
    !showStandingPaywall.value
)
watch(
  [billingIdentity, () => billingBalance.value?.agentScopedBalanceCents],
  ([identity, cents]) => {
    if (cents === undefined || cents < AGENT_LOW_ALLOWANCE_CENTS) return
    agentPanelStore.dismissedLowAllowanceIdentities.delete(identity)
    agentPanelStore.reportedLowAllowanceIdentities.delete(identity)
  },
  { immediate: true }
)
const lowAllowanceRemediation = computed(() =>
  toAgentPaywallRemediation(paywallPresentation.value)
)
function onDismissLowAllowanceNotice(): void {
  agentPanelStore.dismissedLowAllowanceIdentities.add(billingIdentity.value)
}
function onLowAllowanceNoticeShown(): void {
  if (agentPanelStore.reportedLowAllowanceIdentities.has(billingIdentity.value))
    return
  const telemetry = useTelemetry()
  if (!telemetry) return
  agentPanelStore.reportedLowAllowanceIdentities.add(billingIdentity.value)
  telemetry.trackAgentPaywallShown({
    reason: snapshotAuthoritative.value
      ? toAgentPaywallReason(paywallPresentation.value)
      : 'unknown',
    surface: 'low_allowance'
  })
}

const freeUsePlacement = computed(() =>
  !freeUseGrantActive.value ||
  unresolvedPaywallPending.value ||
  agentAllowanceLow.value
    ? 'control'
    : freeUseVariant.value
)

function onFeedback(turnId: string, vote: 'up' | 'down' | null): void {
  const message = entries.value.find(
    (entry) => entry.role === 'assistant' && entry.id === turnId
  )
  const workflowId =
    message?.role === 'assistant'
      ? (message.parts
          .flatMap((part) => (part.type === 'tabLink' ? [part.workflowId] : []))
          .at(-1) ??
        message.workflowId ??
        null)
      : null

  useTelemetry()?.trackAgentMessageFeedback({
    message_id: turnId,
    turn_id: turnId,
    vote,
    workflow_id: workflowId
  })
}

const warnedIncompleteReasons = new Set<string>()

function warnIncompleteHistory(reason: string, announce: boolean): void {
  if (warnedIncompleteReasons.has(reason)) return
  reportError(new Error('Agent thread list ended before its last page'), {
    surface: 'agent',
    errorType: 'agent_thread_list_load_failed',
    tags: { reason }
  })
  if (announce) {
    warnedIncompleteReasons.add(reason)
    toast.warning(t('agent.historyIncomplete'), { duration: 5000 })
  }
  trackAgentError(
    'thread_list_load_failed',
    'pre_acceptance',
    announce ? 'toast' : 'none',
    { retryable: false }
  )
}

const hostFenceMessage = ref<string>()
const hostFenced = computed(() => hostFenceMessage.value !== undefined)
let startedRefreshes = 0
let fencedAtRefresh = 0

const { refreshHistory: runHistoryRefresh, hasCompleteCoverage } =
  useAgentChatHistoryRefresh({
    listThreads: rest.listThreads,
    history,
    untitledChat: () => t('agent.untitledChat'),
    onFailure: (failure, uiTreatment) => {
      if (failure.status === 'incomplete') {
        warnIncompleteHistory(failure.reason, uiTreatment === 'error_overlay')
        return
      }
      const error = failure.cause
      const diagnostics = describeAgentRequestFailure(error)
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_thread_list_load_failed',
        tags: diagnostics,
        fingerprint: agentRequestFailureFingerprint(
          'agent_thread_list_load_failed',
          diagnostics
        )
      })
      const loopbackOnly = isLoopbackOnlyRefusal(error)
      if (loopbackOnly) {
        hostFenceMessage.value = error.message
        fencedAtRefresh = startedRefreshes
      } else if (uiTreatment === 'error_overlay')
        surfaceAgentError(
          'agent_api_failed',
          error instanceof Error ? error.message : String(error)
        )
      trackAgentError(
        'thread_list_load_failed',
        'pre_acceptance',
        loopbackOnly ? 'inline_notice' : uiTreatment,
        {
          retryable: isRetryableRequestFailure(error, false),
          diagnostics
        }
      )
    }
  })

async function refreshHistory(
  ...args: Parameters<typeof runHistoryRefresh>
): ReturnType<typeof runHistoryRefresh> {
  const refresh = ++startedRefreshes
  const outcome = await runHistoryRefresh(...args)
  if (
    (outcome === 'complete' || outcome === 'incomplete') &&
    refresh >= fencedAtRefresh
  )
    hostFenceMessage.value = undefined
  return outcome
}

const provisionalTitles = ref(new Map<string, string>())
const offscreenFailureToasts = new Map<
  ToastId,
  { clientMessageId: string; workspaceId: string | null }
>()

void refreshHistory()

const currentChatReady = computed(
  () =>
    isTranscriptReady.value &&
    threadId.value === history.activeId &&
    selectedTarget.value !== null
)

const historyGroups = computed(() => {
  const id = threadId.value
  if (id === null || !isTranscriptReady.value || id !== history.activeId)
    return history.grouped
  return withCurrentSessionTitle(
    history.grouped,
    history.titleFor(id) || deriveSessionTitle(entries.value)
  )
})

function openBlankChat(source?: Parameters<typeof newChat>[0]): void {
  newChat(source, blankChatIdFor(workflowStore.activeWorkflow))
}

function showBlankChatForVisibleWorkflow(): void {
  const visibleBlankId = blankChatIdFor(workflowStore.activeWorkflow)
  const alreadyShowsIt =
    threadId.value === null &&
    agentPanelStore.followsVisibleWorkflow &&
    conversationStore.activeBlankChatId === visibleBlankId
  if (alreadyShowsIt) return
  openBlankChat()
  agentPanelStore.startFollowingVisibleWorkflow()
}

function knownWorkflowIdForChat(id: string): string | undefined {
  if (threadId.value === id && conversationStore.latestWorkflowId !== undefined)
    return conversationStore.latestWorkflowId
  const knownWorkflowId =
    conversationStore.recallKnownChat(id)?.latestWorkflowId
  if (knownWorkflowId !== undefined) return knownWorkflowId
  return history.sessions.find((session) => session.id === id)?.workflowId
}

function rememberedOpenChatFor(workflowId: string): string | undefined {
  const id = openChats.recall(workflowId)
  return id !== undefined && !history.isDeleted(id) ? id : undefined
}

function hasChatFor(workflowId: string): boolean {
  if (history.sessionsFor(workflowId).length > 0) return true
  const remembered = rememberedOpenChatFor(workflowId)
  if (remembered === undefined) return false
  const rememberedWorkflowId = knownWorkflowIdForChat(remembered)
  return (
    rememberedWorkflowId === undefined || rememberedWorkflowId === workflowId
  )
}

function followedCloudIdFor(workflow: ComfyWorkflow): string | undefined {
  const authoritative = authoritativeCloudIdFor(workflow)
  const bound = nonStaleBoundCloudIdFor(workflow)
  if (
    authoritative !== undefined &&
    bound !== undefined &&
    bound !== authoritative &&
    !hasChatFor(authoritative) &&
    hasChatFor(bound)
  )
    return bound
  return authoritative
}

const workflowChatFollow = useAgentWorkflowChatFollow({
  activeWorkflow: () => workflowStore.activeWorkflow,
  selectedTarget: () => selectedTarget.value,
  currentThreadId: () => threadId.value,
  chatsFor: history.sessionsFor,
  openChatFor: rememberedOpenChatFor,
  workflowIdForChat: knownWorkflowIdForChat,
  forgetOpenChat: openChats.forget,
  followsVisibleWorkflow: () => agentPanelStore.followsVisibleWorkflow,
  userEngaged,
  hasBlankPendingSend: (workflow) =>
    conversationStore.hasPendingSendForOrigin({
      kind: 'blank',
      blankChatId: blankChatIdFor(workflow)
    }),
  cloudIdFor: followedCloudIdFor,
  refreshCloudWorkflowListing,
  refreshHistory,
  isHistoryComplete: (workflowId) => hasCompleteCoverage(workflowId),
  loadThread,
  isThreadMissing: (id) => isThreadDeleted(id) || history.isDeleted(id),
  showBlankChat: showBlankChatForVisibleWorkflow,
  trackThreadStarted: () => {
    if (
      !conversationStore.hasPendingSendForBlankChat(
        conversationStore.activeBlankChatId
      )
    )
      provisionalTitles.value.delete(conversationStore.activeBlankChatId)
    useTelemetry()?.trackAgentThreadStarted({ source: 'history_select' })
  },
  trackChatOpenFailed: (reason) =>
    trackAgentError(
      'chat_open_failed',
      'pre_acceptance',
      agentPanelStore.view.screen === 'chat' ? 'inline_notice' : 'none',
      { chatOpenFailureReason: reason }
    ),
  restoreThreadWorkflow,
  adoptWorkflowTarget: adoptFollowedWorkflow,
  adoptRestoredWorkflowTab
})

const {
  landing,
  openingWorkflowName,
  followTab,
  retireFollow,
  retryFollow: onRetryFollow
} = workflowChatFollow

watch(
  [
    threadId,
    boundWorkflowId,
    editableWorkflowId,
    () => conversationStore.latestWorkflowId
  ],
  ([id, workflowId, targetWorkflowId]) => {
    if (
      id !== null &&
      workflowId !== null &&
      (workflowId === targetWorkflowId ||
        (selectedTarget.value !== null &&
          nonStaleBoundCloudIdFor(selectedTarget.value) === workflowId)) &&
      knownWorkflowIdForChat(id) === workflowId
    )
      openChats.remember(workflowId, id)
  },
  { immediate: true, flush: 'sync' }
)

watch(
  threadId,
  (id, previousId) => {
    if (id === null || previousId !== null) return
    if (workflowChatFollow.isOpeningThread(id)) return
    const title = provisionalTitles.value.get(
      conversationStore.activeBlankChatId
    )
    if (title === undefined) return
    history.rename(id, title)
    provisionalTitles.value.delete(conversationStore.activeBlankChatId)
  },
  { immediate: true, flush: 'sync' }
)

function onOpenHistory(): void {
  retireFollow()
  void refreshHistory()
}

async function onSelectHistory(
  id: string,
  isCurrent: () => boolean
): Promise<boolean> {
  offscreenShowGeneration += 1
  retireFollow()
  if (
    !conversationStore.hasPendingSendForBlankChat(
      conversationStore.activeBlankChatId
    )
  )
    provisionalTitles.value.delete(conversationStore.activeBlankChatId)
  if (currentChatReady.value && id === threadId.value)
    return onShowTarget(isCurrent, warnRestoreFailed)
  const cancelled = composerStore.cancelGateHold()
  if (cancelled !== null)
    withdrawSubmission(
      cancelled.clientMessageId,
      cancelled.snapshot,
      cancelled.revision
    )
  errorAttachRun++
  invalidateNodeAsks()
  composerStore.clearErrorContext()
  cancelWorkflowSelection()
  agentPanelStore.beginWorkflowRestoration()
  canvasStore.stopNodePicking()
  const opened = await loadThread(id, isCurrent)
  if (opened)
    useTelemetry()?.trackAgentThreadStarted({ source: 'history_select' })
  void refreshHistory()
  return opened
}

function userEngaged(): boolean {
  return (
    composerStore.hasDraft ||
    isSending.value ||
    savingReferenceForCurrentDraft.value ||
    promptQueueStore.hasWaiting
  )
}

function restoreChatWorkflow(
  workflowId: string | undefined,
  isCurrent: () => boolean
): Promise<boolean> | boolean {
  return workflowChatFollow.restoreChatWorkflow(workflowId, isCurrent)
}

onBeforeUnmount(retireFollow)

watch(
  () => workflowStore.activeWorkflow,
  workflowChatFollow.activeWorkflowChanged
)

workflowStore.onUserActivation((workflow) => {
  if (workflow.instanceId !== pendingShowTabInstanceId)
    offscreenShowGeneration += 1
  void followTab(workflow)
})

watch(userEngaged, workflowChatFollow.userEngagementChanged)

watch(
  threadId,
  (id) => {
    if (id !== null && !workflowChatFollow.isOpeningThread(id)) retireFollow()
  },
  { flush: 'sync' }
)

const mountedOn = workflowStore.activeWorkflow
if (
  mountedOn !== null &&
  selectedTarget.value !== null &&
  (selectedTarget.value.path !== mountedOn.path ||
    (threadId.value === null &&
      conversationStore.activeBlankChatId !== blankChatIdFor(mountedOn)))
)
  void followTab(mountedOn)

function warnWorkflowChanged(): void {
  toast.warning(t('agent.errorContext.workflowChanged'), { duration: 5000 })
}

function warnNoOriginWorkflow(): void {
  toast.warning(t('agent.errorContext.noOriginWorkflow'), { duration: 5000 })
}

async function openChatForErroredWorkflow(
  workflow: ComfyWorkflow,
  run: number
): Promise<number | null> {
  await followTab(workflow)
  if (run !== errorAttachRun) return null
  if (workflowStore.activeWorkflow?.path !== workflow.path) {
    warnWorkflowChanged()
    return null
  }
  if (selectedTarget.value?.path === workflow.path) return run
  if (showsRememberedChatOf(workflow)) {
    agentPanelStore.setWorkflowTarget(workflow)
    return run
  }
  onNewChat('new_chat_button')
  return errorAttachRun
}

function showsRememberedChatOf(workflow: ComfyWorkflow): boolean {
  const workflowId = authoritativeCloudIdFor(workflow)
  return (
    workflowId !== undefined &&
    threadId.value !== null &&
    openChats.recall(workflowId) === threadId.value
  )
}

async function attachErrorContext(
  context: AgentErrorContext,
  report: AgentErrorReportProducer | null
): Promise<void> {
  const workflow = workflowStore.activeWorkflow
  if (
    context.workflowPath !== undefined &&
    (workflow?.path ?? null) !== context.workflowPath
  ) {
    if (context.workflowPath === null) warnNoOriginWorkflow()
    else warnWorkflowChanged()
    return
  }
  let run = ++errorAttachRun
  if (workflow) {
    const opened = await openChatForErroredWorkflow(workflow, run)
    if (opened === null) return
    run = opened
  }
  agentPanelStore.retainWorkflowTarget()
  const chipId = composerStore.setErrorContext(
    context,
    context.entryPoint
      ? t(
          entryPointAskKey(
            context.entryPoint,
            entryPointAskDistribution(context, { isCloud })
          ),
          context.count
        )
      : undefined
  )
  if (!report) return
  const scope = chatDrafts.uploadScope()
  errorReportToAttach.value = {
    produce: report,
    context,
    chipId,
    isCurrent: () =>
      run === errorAttachRun &&
      composerStore.errorChipId === chipId &&
      chatDrafts.uploadScope() === scope
  }
}

watch(
  () => agentPanelStore.pendingErrorContext,
  (context) => {
    if (!context) return
    const report = agentPanelStore.pendingErrorReport
    agentPanelStore.pendingErrorContext = null
    agentPanelStore.pendingErrorReport = null
    void attachErrorContext(context, report)
  },
  { immediate: true }
)

function buildTranscriptMarkdown(entries: ConversationEntry[]): string {
  return entries
    .map((entry) => {
      if (entry.role === 'user') return `**You:** ${agentMessageText(entry)}`
      const text = entry.parts
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('')
      return `**Agent:** ${text}`
    })
    .join('\n\n')
}

function onCopyMarkdown(id: string): void {
  if (id === history.activeId && id === threadId.value)
    void copy(buildTranscriptMarkdown(entries.value))
  else toast.info(t('agent.copyUnavailable'))
}

const coachSteps = computed<CoachStep[]>(() => [
  {
    card: 'intro',
    target: '#agent-panel-root',
    placement: 'left-center',
    title: t('agent.coachTitle'),
    body: t('agent.coachBody')
  },
  {
    card: 'workflow',
    target: '#agent-composer',
    placement: 'left-end',
    title: t('agent.coachWorkflowTitle'),
    body: t('agent.coachWorkflowBody')
  },
  {
    card: 'history',
    target: '#agent-chat-history',
    placement: 'left-start',
    tooltip: t('agent.showChatHistory'),
    title: t('agent.coachHistoryTitle'),
    body: t('agent.coachHistoryBody')
  }
])

let consentHeldSubmissionId: number | undefined
async function holdSendForConsent(
  clientMessageId: string,
  onAccept: () => void
): Promise<void> {
  let accepted = false
  let exit: 'declined' | 'dismissed' | undefined
  sendGates.hold('consent', clientMessageId)
  try {
    await withConsent(
      'first_message',
      () => {
        accepted = true
        onAccept()
      },
      {
        onExit: (consentExit) => {
          exit = consentExit
        }
      }
    )
  } finally {
    sendGates.end(
      accepted
        ? { gate: 'consent', outcome: 'released', reason: 'accepted' }
        : {
            gate: 'consent',
            outcome: 'dropped',
            reason: exit ?? 'not_completed'
          },
      clientMessageId
    )
  }
}

async function consentAllowsSubmission(
  submissionId: number | undefined,
  clientMessageId: string
): Promise<boolean> {
  let hasConsent = false
  let acceptedIdentity: string | null = null
  consentHeldSubmissionId = submissionId
  try {
    await holdSendForConsent(clientMessageId, () => {
      hasConsent = true
      acceptedIdentity = consentIdentity.value
    })
  } finally {
    if (consentHeldSubmissionId === submissionId)
      consentHeldSubmissionId = undefined
  }
  return (
    composerStore.gateHold?.id === submissionId &&
    hasConsent &&
    consentAccepted.value &&
    consentIdentity.value === acceptedIdentity
  )
}

async function ensureSendAllowed(
  submissionId: number | undefined,
  clientMessageId: string,
  isCurrent: () => boolean
): Promise<boolean> {
  if (
    !consentAccepted.value &&
    !(await consentAllowsSubmission(submissionId, clientMessageId))
  )
    return false
  if (!isCurrent()) return false
  return hasAgentCredential() || signedInForSend(submissionId, isCurrent)
}

async function signedInForSend(
  submissionId: number | undefined,
  isCurrent: () => boolean
): Promise<boolean> {
  const identityBeforeSignIn = consentIdentity.value
  if (!(await ensureSignedIn())) return false
  return (
    isCurrent() &&
    composerStore.gateHold?.id === submissionId &&
    consentAccepted.value &&
    consentIdentity.value === identityBeforeSignIn
  )
}

function recordSendTelemetry(
  originThreadId: string | null,
  attachmentsCount: number,
  nodesCount: number,
  meta: SubmissionMeta
): void {
  pendingTelemetry.set(meta.clientMessageId, {
    attachment_count: attachmentsCount,
    node_tag_count: nodesCount,
    skill_count: meta.skillCount,
    thread_id: originThreadId,
    workflow_id: null,
    client_message_id: meta.clientMessageId,
    input_method: meta.inputMethod,
    starter_prompt_id: meta.starterPrompt?.id ?? null,
    starter_prompt_click_id: meta.starterPrompt?.clickId ?? null,
    canvas_stale_cause: null,
    canvas_node_count: null,
    canvas_live_node_count: null,
    canvas_cleared_since_last_send: false,
    ...(proactive.attribution.value && {
      proactive_greeting: { ...proactive.attribution.value }
    })
  })
}

function resolveSendSelection(
  nodes: SelectedNode[] | ((target: ComfyWorkflow | null) => SelectedNode[]),
  capturedWorkflow: ComfyWorkflow | undefined,
  stagedTarget?: ComfyWorkflow
): {
  selectionWorkflow: ComfyWorkflow | null | undefined
  sentNodes: SelectedNode[]
} | null {
  const selectionWorkflow =
    typeof nodes !== 'function' && nodes.length > 0 && stagedTarget
      ? stagedTarget
      : capturedWorkflow
  const sentNodes =
    typeof nodes === 'function' ? nodes(selectionWorkflow ?? null) : nodes
  if (
    stagedTarget !== undefined &&
    sentNodes.length > 0 &&
    selectedTarget.value?.instanceId !== stagedTarget.instanceId
  )
    return null
  return { selectionWorkflow, sentNodes }
}

async function sendTurn(
  text: string,
  attachments: ComposerAttachment[],
  nodes: SelectedNode[] | ((target: ComfyWorkflow | null) => SelectedNode[]),
  references: WorkflowReference[],
  meta: SubmissionMeta,
  releaseGate?: () => void,
  isCurrent: () => boolean = () => true,
  stagedTarget?: ComfyWorkflow
): Promise<DraftSendOutcome> {
  commitCanvasPlacement()
  const submissionId = composerStore.gateHold?.id
  try {
    if (
      !(await ensureSendAllowed(submissionId, meta.clientMessageId, isCurrent))
    )
      return 'withdrawn'
    const originThreadId = threadId.value
    const targetWorkflow = stagedTarget ?? selectedTarget.value ?? null
    const targetTabPath = targetWorkflow?.path ?? null
    const targetTabInstanceId = targetWorkflow?.instanceId ?? null
    const turnOrigin: TurnOrigin =
      targetTabPath === null
        ? null
        : {
            tabPath: targetTabPath,
            tabInstanceId: targetTabInstanceId ?? undefined
          }
    const selection = resolveSendSelection(
      nodes,
      originWorkflow(turnOrigin),
      stagedTarget
    )
    if (selection === null) return 'withdrawn'
    const { selectionWorkflow, sentNodes } = selection
    recordSendChatVersion(
      meta.clientMessageId,
      stagedTarget ?? selectionWorkflow ?? undefined
    )
    recordSendTelemetry(
      originThreadId,
      attachments.length,
      sentNodes.length,
      meta
    )
    releaseGate?.()
    const sentUsageScope = proactive.scope.value
    try {
      const sent = await sendWithFundsRecheck((onAccepted) =>
        sendMessage(
          text,
          attachments,
          sentNodes,
          references,
          () => (selectionWorkflow ? cloudIdFor(selectionWorkflow) : undefined),
          meta.clientMessageId,
          () => {
            composerStore.clearPendingSendDraft(meta.clientMessageId)
            proactive.accepted(sentUsageScope)
            onAccepted()
          },
          targetTabPath,
          targetTabInstanceId
        )
      )
      return sent ? 'sent' : 'failed'
    } finally {
      if (proactive.scope.value === sentUsageScope) void proactive.refresh()
    }
  } finally {
    pendingTelemetry.delete(meta.clientMessageId)
    pendingSendChatVersions.delete(meta.clientMessageId)
  }
}

const {
  submit: submitDraft,
  submitDirect: onSendDirect,
  withdrawSubmission
} = useAgentDraftSubmission({
  canSubmit: () =>
    !savingReferenceForCurrentDraft.value &&
    !isSending.value &&
    !attachment.derivingWorkflow.value &&
    composerStore.gateHold === null,
  onSubmit: agentPanelStore.retainWorkflowTarget,
  onRejected: sendGates.rejectDraft,
  target: () => selectedTarget.value,
  activeTabPath: () =>
    activeBlankChatTabPath.value ?? workflowStore.activeWorkflow?.path ?? null,
  editableWorkflowId: () => editableWorkflowId.value,
  workspaceId: () => workspaceStore.activeWorkspaceId ?? null,
  selection: {
    staged: selectionTags,
    workflow: () => nodeReferenceWorkflow,
    consume: consumeSelection,
    replace: (nodes) => withoutPickTelemetry(() => replaceSelectionTags(nodes)),
    exit: canvasStore.stopNodePicking
  },
  send: (
    text,
    attachments,
    nodes,
    references,
    meta,
    releaseGate,
    stagedTarget
  ) =>
    sendTurn(
      text,
      attachments,
      nodes,
      references,
      meta,
      releaseGate,
      undefined,
      stagedTarget
    )
})

const promptQueueBusy = computed(
  () => isHydrating.value || isStreaming.value || isSending.value
)

const { handleComposerSend, settleActiveAndPump } = useAgentPromptQueue({
  isBusy: () => promptQueueBusy.value,
  submitDraft,
  sendItem: async (item) => {
    const startGeneration = chatDrafts.draftGeneration.value
    const clientMessageId = uuidv4()
    const assetIds = item.attachments.map(({ id }) => id)
    if (assetIds.length > 0)
      composerStore.retainAssets(
        pendingAssetOwnerKey(clientMessageId),
        assetIds
      )
    const parsed = parseSkillReferenceText(item.text, item.references)
    composerStore.holdPendingSendDraft(clientMessageId, {
      tabPath:
        activeBlankChatTabPath.value ??
        workflowStore.activeWorkflow?.path ??
        item.target?.path ??
        selectedTarget.value?.path,
      text: item.text,
      workflowReferences: item.references,
      expectedText: parsed.text,
      expectedSkillName: parsed.skillReference?.name,
      knownTurnIds: conversationStore.knownUserTurnIds()
    })
    try {
      const outcome = await sendTurn(
        item.text,
        item.attachments,
        (target) => queuedNodesFor(item, target),
        item.references,
        {
          clientMessageId,
          inputMethod: 'typed',
          starterPrompt: null,
          skillCount: promptSkillCount(item.prompt)
        },
        undefined,
        () =>
          promptQueueStore.runningId === item.id &&
          chatDrafts.draftGeneration.value === startGeneration
      )
      if (
        outcome === 'withdrawn' &&
        chatDrafts.draftGeneration.value !== startGeneration
      )
        return 'deferred'
      return outcome === 'sent'
    } finally {
      if (!conversationStore.getPendingSend(clientMessageId)) {
        composerStore.clearPendingSendDraft(clientMessageId)
        composerStore.releaseRetainedAssets(
          pendingAssetOwnerKey(clientMessageId)
        )
      }
    }
  },
  deferCapture: () => {
    canvasStore.stopNodePicking()
    consumeSelection()
  }
})
watch(
  [promptQueueBusy, chatDrafts.draftKey],
  ([busy, key], [wasBusy, previousKey]) => {
    if (!busy && (wasBusy || key !== previousKey)) void settleActiveAndPump()
  }
)
void until(currentChatReady)
  .toBe(true)
  .then(nextTick)
  .then(() => {
    if (promptQueueStore.runningId) void settleActiveAndPump()
  })

function onDeletePendingSend(clientMessageId: string): void {
  conversationStore.takePendingSend(clientMessageId)
  composerStore.clearPendingSendDraft(clientMessageId)
  composerStore.releaseRetainedAssets(pendingAssetOwnerKey(clientMessageId))
}

function canRetryPendingFailure(
  failure: PendingSendFailure | undefined
): boolean {
  if (!failure || failure.retryable === false) return false
  if (failure.kind === 'disowned' || failure.kind === 'target_unavailable')
    return false
  if (failure.kind !== 'retry_after') return true
  return failure.retryAtMs === undefined || failure.retryAtMs <= Date.now()
}

function retryablePendingSend(clientMessageId: string) {
  const pending = conversationStore.getPendingSend(clientMessageId)
  if (!pending || pending.status !== 'failed') return null
  if (
    (pending.workspaceId ?? null) !== (workspaceStore.activeWorkspaceId ?? null)
  )
    return null
  if (!canRetryPendingFailure(pending.failure)) return null
  if (
    savingReferenceFor(draftKeyForOrigin(pending.origin)) ||
    conversationStore.isOriginBusy(pending.origin)
  )
    return null
  return pending
}

function buildRetryMetadata(
  retryClientMessageId: string,
  retried: NonNullable<ReturnType<typeof conversationStore.getPendingSend>>
): AgentMessageSentMetadata {
  const starter = retried.starterPrompt
  return {
    attachment_count: retried.sentAttachments.length,
    node_tag_count: retried.sentTags.length,
    skill_count: retried.skillReference ? 1 : 0,
    thread_id:
      retried.origin.kind === 'thread' ? retried.origin.threadId : null,
    workflow_id: null,
    client_message_id: retryClientMessageId,
    input_method: retried.inputMethod ?? 'typed',
    starter_prompt_id: starter ? starter.id : null,
    starter_prompt_click_id: starter ? starter.clickId : null,
    canvas_stale_cause: null,
    canvas_node_count: null,
    canvas_live_node_count: null,
    canvas_cleared_since_last_send: false,
    ...(proactive.attribution.value && {
      proactive_greeting: { ...proactive.attribution.value }
    })
  }
}

function pendingSendTurnOrigin(
  retried: Pick<
    NonNullable<ReturnType<typeof conversationStore.getPendingSend>>,
    'targetTabPath' | 'targetTabInstanceId'
  >
): TurnOrigin {
  if (retried.targetTabPath)
    return {
      tabPath: retried.targetTabPath,
      tabInstanceId: retried.targetTabInstanceId ?? undefined
    }
  if (retried.targetTabInstanceId)
    return { tabPath: '', tabInstanceId: retried.targetTabInstanceId }
  return null
}

function recordRetryTelemetry(
  retryClientMessageId: string,
  retried: NonNullable<ReturnType<typeof conversationStore.getPendingSend>>
): void {
  pendingTelemetry.set(
    retryClientMessageId,
    buildRetryMetadata(retryClientMessageId, retried)
  )
}

async function dispatchRetryPendingSend(
  retryClientMessageId: string,
  retried: NonNullable<ReturnType<typeof conversationStore.getPendingSend>>
): Promise<void> {
  const selectionWorkflow = originWorkflow(pendingSendTurnOrigin(retried))
  const sentUsageScope = proactive.scope.value
  recordSendChatVersion(retryClientMessageId, selectionWorkflow)
  try {
    await sendWithFundsRecheck((onAccepted) =>
      sendMessage(
        retried.rawText,
        retried.sentAttachments,
        retried.sentTags,
        retried.workflowReferences,
        () => (selectionWorkflow ? cloudIdFor(selectionWorkflow) : undefined),
        retryClientMessageId,
        () => {
          composerStore.clearPendingSendDraft(retryClientMessageId)
          proactive.accepted(sentUsageScope)
          onAccepted()
        },
        retried.targetTabPath ?? null,
        retried.targetTabInstanceId ?? null
      )
    )
  } finally {
    pendingTelemetry.delete(retryClientMessageId)
    pendingSendChatVersions.delete(retryClientMessageId)
    if (proactive.scope.value === sentUsageScope) void proactive.refresh()
    if (!conversationStore.getPendingSend(retryClientMessageId))
      composerStore.releaseRetainedAssets(
        pendingAssetOwnerKey(retryClientMessageId)
      )
  }
}

async function onRetryPendingSend(clientMessageId: string): Promise<void> {
  if (!retryablePendingSend(clientMessageId)) return
  if (!hasAgentCredential() && !(await ensureSignedIn())) return

  const retryClientMessageId = uuidv4()
  const retried = conversationStore.retryPendingSend(
    clientMessageId,
    retryClientMessageId
  )
  if (!retried) return
  composerStore.transferPendingSendDraft(
    clientMessageId,
    retryClientMessageId,
    retried.origin.kind === 'thread' ? retried.origin.threadId : null
  )
  composerStore.transferRetainedAssets(
    pendingAssetOwnerKey(clientMessageId),
    pendingAssetOwnerKey(retryClientMessageId)
  )
  recordRetryTelemetry(retryClientMessageId, retried)
  await dispatchRetryPendingSend(retryClientMessageId, retried)
}

function matchesNodeAskWorkflow(
  workflow: ComfyWorkflow | null,
  ask: AgentNodeAsk
): boolean {
  const pathMatches = workflow?.path === ask.workflowPath
  const instanceMatches =
    ask.workflowInstanceId === undefined ||
    workflow?.instanceId === ask.workflowInstanceId
  return pathMatches && instanceMatches
}

function nodeAskWorkflowOpen(ask: AgentNodeAsk): boolean {
  if (matchesNodeAskWorkflow(workflowStore.activeWorkflow, ask)) return true
  toast.warning(t('agent.nodeAsk.workflowChanged'), { duration: 5000 })
  return false
}

function holdNodeAsk(
  ask: AgentNodeAsk,
  warningKey:
    | 'agent.nodeAsk.busy'
    | 'agent.nodeAsk.notSent' = 'agent.nodeAsk.busy'
): void {
  if (composerStore.hasDraft) {
    toast.warning(t(warningKey), { duration: 5000 })
    return
  }
  replaceSelectionTags(ask.nodes)
  const staged = composerStore.prompt
  const gap = !staged.text || staged.text.endsWith(' ') ? '' : ' '
  composerStore.restorePrompt(
    { text: `${staged.text}${gap}${ask.text}`, references: staged.references },
    []
  )
  composerStore.markNodeAskPrompt(ask.inputMethod)
}

function nodeAskTargetMismatch(ask: AgentNodeAsk): boolean {
  if (ask.workflowPath === undefined && ask.workflowInstanceId === undefined)
    return false
  if (matchesNodeAskWorkflow(selectedTarget.value, ask)) return false
  toast.warning(t('agent.nodeAsk.workflowChanged'), { duration: 5000 })
  return true
}

function isChatBusyForNodeAsk(): boolean {
  return isStreaming.value || isSending.value || status.value === 'thinking'
}

function needsNodeAskFollow(workflow: ComfyWorkflow | null): boolean {
  if (workflow === null) return false
  if (
    selectedTarget.value?.path !== workflow.path ||
    selectedTarget.value?.instanceId !== workflow.instanceId
  )
    return true
  return (
    threadId.value === null &&
    conversationStore.activeBlankChatId !== blankChatIdFor(workflow)
  )
}

function isNodeAskScopeCurrent(ask: AgentNodeAsk, scope: number): boolean {
  if (scope !== nodeAskScope) return false
  if (!matchesNodeAskWorkflow(workflowStore.activeWorkflow, ask)) return false
  return (
    (ask.workflowPath === undefined && ask.workflowInstanceId === undefined) ||
    matchesNodeAskWorkflow(selectedTarget.value, ask)
  )
}

async function submitPreparedNodeAsk(
  ask: AgentNodeAsk,
  scope: number
): Promise<void> {
  const outcome = await onSendDirect({
    text: ask.text,
    nodes: ask.nodes,
    inputMethod: ask.inputMethod
  })
  if (!isNodeAskScopeCurrent(ask, scope)) return
  if (outcome === 'rejected') holdNodeAsk(ask)
  else if (outcome === 'withdrawn_unrestored')
    holdNodeAsk(ask, 'agent.nodeAsk.notSent')
}

async function sendNodeAsk(ask: AgentNodeAsk, scope: number): Promise<void> {
  const workflow = workflowStore.activeWorkflow
  if (!nodeAskWorkflowOpen(ask)) return
  if (needsNodeAskFollow(workflow) && workflow !== null)
    await followTab(workflow)
  if (isHydrating.value) await until(isHydrating).toBe(false)
  if (scope !== nodeAskScope || !nodeAskWorkflowOpen(ask)) return
  agentPanelStore.retainWorkflowTarget()
  if (nodeAskTargetMismatch(ask)) return
  if (isChatBusyForNodeAsk()) {
    holdNodeAsk(ask)
    return
  }
  void submitPreparedNodeAsk(ask, scope)
}

async function drainNodeAskQueue(): Promise<void> {
  if (drainingNodeAsks) return
  drainingNodeAsks = true
  try {
    while (nodeAskQueue.length > 0) {
      const ask = nodeAskQueue.shift()
      if (!ask) continue
      await sendNodeAsk(ask, nodeAskScope)
    }
  } finally {
    drainingNodeAsks = false
  }
}
function onStop(method: AgentStopMethod): void {
  if (gateHoldOnCurrentChat.value) {
    const cancelled = composerStore.cancelGateHold()
    if (cancelled !== null)
      withdrawSubmission(
        cancelled.clientMessageId,
        cancelled.snapshot,
        cancelled.revision
      )
    return
  }
  void stopTurn(method)
}

function onRenameChat(title: string): void {
  if (threadId.value === null)
    provisionalTitles.value.set(conversationStore.activeBlankChatId, title)
  else history.rename(threadId.value, title)
}

function onRenameHistory(id: string, title: string): void {
  history.rename(id, title)
}

const deleteFailureToastIds = new Map<string, ToastId>()

function dismissDeleteFailureToast(id: string): void {
  const failureToastId = deleteFailureToastIds.get(id)
  if (failureToastId === undefined) return
  deleteFailureToastIds.delete(id)
  toast.dismiss(failureToastId)
}

function forgetChatLocally(
  id: string,
  { discardLiveThread = true }: { discardLiveThread?: boolean } = {}
): void {
  dismissDeleteFailureToast(id)
  forgetChat(id)
  if (discardLiveThread) {
    for (const clientMessageId of discardThread(id)) {
      composerStore.clearPendingSendDraft(clientMessageId)
      composerStore.releaseRetainedAssets(pendingAssetOwnerKey(clientMessageId))
    }
  }
  openChats.forget(id)
  chatDrafts.discardChatDraft(id)
}

onBeforeUnmount(() => {
  for (const toastId of deleteFailureToastIds.values()) toast.dismiss(toastId)
  deleteFailureToastIds.clear()
})

const { deleteChat } = useAgentChatDeletion({
  deleteThread: (id) => rest.deleteThread(id),
  history,
  onOptimisticDelete: (id, { previousActiveId }) => {
    dismissDeleteFailureToast(id)
    const isCurrent =
      id === previousActiveId ||
      (previousActiveId === null && id === threadId.value)
    if (isCurrent) onNewChat('history_delete')
  },
  onCommitDelete: (id) => {
    forgetChatLocally(id)
  },
  onDeleteFailed: (id, retry, error) => {
    const diagnostics = describeAgentRequestFailure(error)
    reportError(error, {
      surface: 'agent',
      errorType: 'agent_thread_delete_failed',
      tags: diagnostics,
      fingerprint: agentRequestFailureFingerprint(
        'agent_thread_delete_failed',
        diagnostics
      )
    })
    notifyDeleteChatFailed(id, retry)
  },
  onFallbackRefresh: () => {
    void refreshHistory('none')
  }
})

function notifyDeleteChatFailed(id: string, retry: () => void): void {
  const previous = deleteFailureToastIds.get(id)
  if (previous !== undefined) toast.dismiss(previous)
  const toastId = createToastId()
  deleteFailureToastIds.set(id, toastId)
  toast.error(t('agent.deleteFailed'), {
    id: toastId,
    action: {
      label: t('g.retry'),
      onClick: () => {
        const isCurrentToast = deleteFailureToastIds.get(id) === toastId
        if (isCurrentToast) deleteFailureToastIds.delete(id)
        toast.dismiss(toastId)
        if (!isCurrentToast || history.isDeleted(id)) return
        retry()
      }
    }
  })
}

function onDeleteHistory(id: string): void {
  void deleteChat(id)
}

onBeforeUnmount(
  workflowStore.$onAction(({ name, args, after }) => {
    if (name !== 'deleteWorkflow') return
    const [workflow] = args
    if (workflow.isTemporary) return
    const deletedWorkflowId =
      persistedCloudIdFor(workflow) ??
      (agentPanelStore.isRetainedTarget(workflow)
        ? (boundWorkflowId.value ?? undefined)
        : undefined)
    if (deletedWorkflowId === undefined) return
    after(() => {
      forgetCloudWorkflowId(deletedWorkflowId)
      bindingStore.unbindWorkflow(deletedWorkflowId)
      for (const session of history.dropByWorkflow(deletedWorkflowId)) {
        forgetChatLocally(session.id, {
          discardLiveThread: session.id !== threadId.value
        })
      }
      const remembered = openChats.recall(deletedWorkflowId)
      if (remembered !== undefined) {
        forgetChatLocally(remembered, {
          discardLiveThread: remembered !== threadId.value
        })
      }
    })
  })
)

function resetComposerForChatSwitch(): void {
  if (
    !conversationStore.hasPendingSendForBlankChat(
      conversationStore.activeBlankChatId
    )
  )
    provisionalTitles.value.delete(conversationStore.activeBlankChatId)
  const cancelled = composerStore.cancelGateHold()
  if (cancelled !== null)
    withdrawSubmission(
      cancelled.clientMessageId,
      cancelled.snapshot,
      cancelled.revision
    )
  cancelWorkflowSelection()
  canvasStore.stopNodePicking()
  replaceSelectionTags([])
  dismissedSelectionSignature.value = null
  errorAttachRun++
  invalidateNodeAsks()
}

function openFailedBlankTab(blankChatId: string): ComfyWorkflow | undefined {
  const tabKey = conversationStore.tabKeyForBlankChat(blankChatId)
  if (tabKey === null) return undefined
  return workflowStore.openWorkflows.find(
    (workflow) => workflow.instanceId === tabKey
  )
}

function dismissOffscreenFailureToast(toastId: ToastId): void {
  toast.dismiss(toastId)
  offscreenFailureToasts.delete(toastId)
}

function isOffscreenBlankSendCurrent(
  blankChatId: string,
  originWorkspaceId: string | null
): boolean {
  const activeWorkspace = workspaceStore.activeWorkspaceId ?? null
  return (
    activeWorkspace === originWorkspaceId &&
    conversationStore.hasPendingSendForBlankChat(blankChatId, activeWorkspace)
  )
}

function reopenOffscreenBlankFallback(
  blankChatId: string,
  toastId: ToastId
): void {
  if (!reopenBlankChat(blankChatId)) return
  void proactive.refresh()
  agentPanelStore.startFollowingVisibleWorkflow()
  dismissOffscreenFailureToast(toastId)
}

let offscreenShowGeneration = 0
let pendingShowTabInstanceId: string | null = null

async function activateAndShowFailedBlankTab(
  originTab: ComfyWorkflow,
  blankChatId: string,
  toastId: ToastId,
  originWorkspaceId: string | null,
  showGeneration: number
): Promise<void> {
  const isShowCurrent = () =>
    showGeneration === offscreenShowGeneration &&
    isOffscreenBlankSendCurrent(blankChatId, originWorkspaceId)
  let activated: boolean
  pendingShowTabInstanceId = originTab.instanceId
  try {
    activated = await workflowService.openWorkflow(originTab, {
      initiator: 'user',
      isCurrent: isShowCurrent
    })
  } catch {
    activated = false
  } finally {
    if (showGeneration === offscreenShowGeneration)
      pendingShowTabInstanceId = null
  }
  if (showGeneration !== offscreenShowGeneration) return
  if (!isOffscreenBlankSendCurrent(blankChatId, originWorkspaceId)) {
    dismissOffscreenFailureToast(toastId)
    return
  }
  if (activated) {
    retireFollow()
    conversationStore.setBlankChatIdForTab(originTab.instanceId, blankChatId)
    if (
      threadId.value !== null ||
      conversationStore.activeBlankChatId !== blankChatId
    )
      reopenBlankChat(blankChatId)
    agentPanelStore.startFollowingVisibleWorkflow()
    dismissOffscreenFailureToast(toastId)
    return
  }
  reopenOffscreenBlankFallback(blankChatId, toastId)
}

function showOffscreenBlankSend(
  blankChatId: string,
  toastId: ToastId,
  originWorkspaceId: string | null
): void {
  const showGeneration = ++offscreenShowGeneration
  if (!isOffscreenBlankSendCurrent(blankChatId, originWorkspaceId)) {
    dismissOffscreenFailureToast(toastId)
    return
  }
  agentPanelStore.open()
  agentPanelStore.view = { screen: 'chat' }
  retireFollow()
  resetComposerForChatSwitch()
  const originTab = openFailedBlankTab(blankChatId)
  if (originTab === undefined) {
    reopenOffscreenBlankFallback(blankChatId, toastId)
    return
  }
  if (workflowStore.activeWorkflow?.path === originTab.path) {
    conversationStore.setBlankChatIdForTab(originTab.instanceId, blankChatId)
    reopenOffscreenBlankFallback(blankChatId, toastId)
    return
  }
  if (selectedTarget.value?.path === originTab.path)
    agentPanelStore.startFollowingVisibleWorkflow()
  void activateAndShowFailedBlankTab(
    originTab,
    blankChatId,
    toastId,
    originWorkspaceId,
    showGeneration
  )
}

function notifyOffscreenBlankSendFailed({
  clientMessageId,
  blankChatId
}: OffscreenBlankSendFailure): void {
  const activeWorkspace = workspaceStore.activeWorkspaceId ?? null
  const originWorkspaceId =
    conversationStore.getPendingSend(clientMessageId)?.workspaceId ??
    activeWorkspace
  if (activeWorkspace !== originWorkspaceId) {
    conversationStore.takePendingSend(clientMessageId)
    composerStore.clearPendingSendDraft(clientMessageId)
    composerStore.releaseRetainedAssets(pendingAssetOwnerKey(clientMessageId))
    return
  }
  const toastId = createToastId()
  offscreenFailureToasts.set(toastId, {
    clientMessageId,
    workspaceId: originWorkspaceId
  })
  toast.error(t('agent.sendFailedOffscreen'), {
    id: toastId,
    action: {
      label: t('agent.sendFailedOffscreenShow'),
      onClick: () =>
        showOffscreenBlankSend(blankChatId, toastId, originWorkspaceId)
    }
  })
}

function discardBlankComposerBeforeNewChat(): void {
  const targetBlankOrigin = {
    kind: 'blank' as const,
    blankChatId: blankChatIdFor(workflowStore.activeWorkflow)
  }
  if (
    threadId.value !== null ||
    conversationStore.activeBlankChatId !== targetBlankOrigin.blankChatId
  )
    return
  for (const discardedId of conversationStore.discardFailedPendingSends(
    targetBlankOrigin,
    workspaceStore.activeWorkspaceId ?? null
  )) {
    composerStore.clearPendingSendDraft(discardedId)
    composerStore.releaseRetainedAssets(pendingAssetOwnerKey(discardedId))
  }
  for (const { id } of composerStore.attachments) attachment.cancelUpload(id)
  chatDrafts.resetUploadScope(targetBlankOrigin.blankChatId)
}

function advanceBlankTabIfPending(): void {
  const targetBlankOrigin = {
    kind: 'blank' as const,
    blankChatId: blankChatIdFor(workflowStore.activeWorkflow)
  }
  if (conversationStore.hasPendingSendForOrigin(targetBlankOrigin))
    conversationStore.advanceBlankChatIdForTab(
      workflowStore.activeWorkflow?.instanceId ?? null
    )
}

function onNewChat(
  source: 'new_chat_button' | 'history_back' | 'history_delete'
): void {
  offscreenShowGeneration += 1
  retireFollow()
  if (source === 'history_back') {
    openBlankChat()
    agentPanelStore.startFollowingVisibleWorkflow()
    return
  }
  if (source === 'history_delete') {
    resetComposerForChatSwitch()
    advanceBlankTabIfPending()
    openBlankChat(source)
    void proactive.refresh()
    agentPanelStore.startFollowingVisibleWorkflow()
    return
  }
  discardBlankComposerBeforeNewChat()
  resetComposerForChatSwitch()
  advanceBlankTabIfPending()
  openBlankChat(source)
  composerStore.clearDraft()
  promptQueueStore.clear()
  void proactive.refresh()
  agentPanelStore.startFollowingVisibleWorkflow()
}

const fileInput = ref<HTMLInputElement>()
const assetDragActive = ref(false)
let assetDragDepth = 0

watch(
  selectedTarget,
  (target) => {
    canvasStore.stopNodePicking()
    composerStore.setNodeScope(target?.instanceId ?? null)
    nodeReferenceWorkflow = null
  },
  { flush: 'sync' }
)

watch(
  () => workflowStore.activeWorkflow,
  () => {
    canvasStore.stopNodePicking()
  },
  { flush: 'sync' }
)

// Target startup is an explicit session event, not a read of a thread ID that
// happens to have been assigned by start(). Register scope cleanup first.
start({
  restore:
    agentPanelStore.view.screen !== 'history' ||
    (agentPanelStore.view.selection.status === 'idle' &&
      threadId.value === agentPanelStore.view.previousThreadId)
})
// The draft key joins the trigger so a new chat that replaces a pending one
// on the same tab (same thread id and path) still claims its saved draft.
watch(
  [threadId, activeBlankChatTabPath, chatDrafts.draftKey],
  ([id, tabPath]) => composerStore.trackDraftThread(id, tabPath),
  { immediate: true, flush: 'sync' }
)

watch(
  () => agentPanelStore.pendingCloudHandoff,
  (prompt) => {
    if (!prompt) return
    composerStore.setText(
      [composerStore.draft, prompt].filter(Boolean).join('\n\n')
    )
    agentPanelStore.pendingCloudHandoff = null
  },
  { immediate: true }
)

watch(() => canvasStore.currentGraph, canvasStore.stopNodePicking, {
  flush: 'sync'
})

function onSelectNodes(): void {
  if (!canReferenceNodes.value || canvasStore.isPickingNodes) return
  const canvas = useApp().canvas
  if (!canvas) return

  const merged = new Map<string, LGraphNode>(
    [...canvas.selectedItems]
      .filter(isLGraphNode)
      .map((node) => [workflowStore.nodeToNodeLocatorId(node), node] as const)
  )
  const rootGraph = useApp().rootGraphOrUndefined
  const hostPath = viewedHostPath()?.join('/')
  for (const tag of selectionTags.value) {
    if (tag.address !== undefined && nodeAddressScope(tag.address) !== hostPath)
      continue
    const key = tag.locatorId ?? tag.id
    const node = rootGraph && getNodeByLocatorId(rootGraph, key)
    if (node) merged.set(key, node)
  }
  if (merged.size) {
    canvas.selectItems([...merged.values()])
  }
  canvasStore.startNodePicking()
  void nextTick(() => {
    if (canvasStore.isPickingNodes) canvas.canvas.focus()
  })
}

const assetsStore = useAssetsStore()
let inputAssetRefresh: Promise<unknown> = Promise.resolve()

const attachment = useAttachment({
  validate: isValidAgentAttachment,
  upload: async (file, signal) => {
    const uploaded = await rest.uploadImage(file, file.name, signal)
    const filename = uploaded.name ?? file.name
    return {
      ref: filename,
      url: isHdrImageFilename(file.name)
        ? undefined
        : api.apiURL(
            `/view?filename=${encodeURIComponent(filename)}&type=input`
          )
    }
  },
  resolveStoredPreview: async (file, ref) =>
    isHdrImageFilename(file.name)
      ? ((await findServerPreviewUrl(ref)) ?? undefined)
      : undefined,
  // The library caches input assets; without this refresh a just-uploaded file
  // is neither listed in the Assets tab nor mentionable this session. One run
  // per settled batch, chained, because the query queue coalesces an
  // overlapping refresh into the in-flight one instead of scheduling a
  // trailing pass.
  onUploaded: () => {
    inputAssetRefresh = inputAssetRefresh
      .then(() => assetsStore.inputAssets.loadNew())
      .catch(() => undefined)
  },
  maxBytes: () => flags.maxUploadSize ?? MAX_ATTACHMENT_BYTES,
  onError: warnAttachment,
  onDuplicate: notifyDuplicateAttachments,
  draftScope: () => chatDrafts.uploadScope(),
  staged: () => composerStore.attachments,
  stage: composerStore.addAttachment,
  stagedForSource: composerStore.attachmentsOwning,
  stageForSource: composerStore.addAttachmentForSource,
  update: composerStore.updateAttachment,
  remove: composerStore.removeAttachment
})

watch(
  [
    () => resolvedUserInfo.value?.id,
    () => workspaceStore.activeWorkspaceId,
    () => assetsStore.deletingAssetIds.size
  ],
  attachment.forgetUploads
)

async function attachErrorReportFile(
  file: File,
  chipId: string
): Promise<boolean> {
  const attachmentId = await attachment.addFile(file)
  if (!attachmentId) return false
  composerStore.updateAttachment(attachmentId, { errorReportChipId: chipId })
  return true
}

watch(
  errorReportToAttach,
  async (pending) => {
    if (!pending) return
    errorReportToAttach.value = null
    const markUnavailable = () => {
      if (pending.isCurrent())
        composerStore.markErrorReportMissing(pending.chipId)
    }
    try {
      const outcome = await produceErrorReport(pending.produce)
      if (outcome.status === 'timed_out') {
        reportError('Error report not ready in time', {
          surface: 'agent',
          errorType: 'agent_error_report_timeout',
          level: 'warning'
        })
        markUnavailable()
        return
      }
      const { report } = outcome
      if (!pending.isCurrent() || report.status === 'not_needed') return
      if (report.status === 'unavailable') {
        markUnavailable()
        return
      }
      const file = buildErrorReportFile(report.text, pending.context)
      if (!file) {
        reportError('Error report too large or empty to attach', {
          surface: 'agent',
          errorType: 'agent_error_report_unattachable',
          level: 'warning'
        })
        markUnavailable()
        return
      }
      if (!(await attachErrorReportFile(file, pending.chipId)))
        markUnavailable()
    } catch (error) {
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_error_report_attachment_failure'
      })
      markUnavailable()
    }
  },
  { immediate: true }
)

watch(
  () => workspaceStore.activeWorkspaceId,
  (nextWorkspaceId) => {
    const activeWorkspace = nextWorkspaceId ?? null
    for (const [toastId, entry] of offscreenFailureToasts) {
      if (entry.workspaceId === activeWorkspace) continue
      toast.dismiss(toastId)
      offscreenFailureToasts.delete(toastId)
    }
    for (const clientMessageId of conversationStore.discardPendingSendsOutsideWorkspace(
      activeWorkspace,
      composerStore.gateHold?.clientMessageId
    )) {
      composerStore.clearPendingSendDraft(clientMessageId)
      composerStore.releaseRetainedAssets(pendingAssetOwnerKey(clientMessageId))
    }
  }
)

function notifyDuplicateAttachments(names: string[]): void {
  toast.info(
    t(
      'agent.attachmentsAlreadyAdded',
      { name: names[0], count: names.length },
      names.length
    ),
    { duration: 3500 }
  )
}

onBeforeUnmount(() =>
  runPanelTeardown({
    cancelAllUploads: () => {
      attachment.cancelAllUploads()
    }
  })
)

function onAttach(): void {
  canvasStore.stopNodePicking()
  useTelemetry()?.trackAgentAttachButtonClicked({ method: 'menu' })
  fileInput.value?.click()
}

async function onAttachFiles(files: File[]): Promise<void> {
  if (await attachment.addFiles(files))
    useTelemetry()?.trackAgentAttachButtonClicked({ method: 'paste' })
}

function onOpenAssets(): void {
  canvasStore.stopNodePicking()
  sidebarTabStore.activeSidebarTabId = 'assets'
}

function onMentionPick(node: SelectedNode): void {
  if (!canReferenceNodes.value) return
  const stagedBefore = selectionTags.value.length
  withoutPickTelemetry(() => addSelectionTag(node))
  if (selectionTags.value.length > stagedBefore)
    useTelemetry()?.trackAgentNodeTagged({
      source: 'mention_picker',
      node_count: 1
    })
}

function onRemoveSelectionTag(id: string): void {
  const node = canvasStore.selectedItems.filter(isLGraphNode).find((item) => {
    const node = toSelectedNode(item)
    return node !== undefined && selectedNodeKey(node) === id
  })
  removeSelectionTag(id)
  if (node) {
    canvasStore.canvas?.deselect(node)
    canvasStore.canvas?.setDirty(true)
  }
}

function onClosePanel(): void {
  canvasStore.stopNodePicking()
  useTelemetry()?.trackAgentCloseButtonClicked()
  agentPanelStore.close('close_button')
}

async function onFilesPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = input.files
  if (files && files.length > 0) await attachment.addFiles(Array.from(files))
  input.value = ''
}

function isAssetDrag(event: DragEvent): boolean {
  // Bare text/uri-list matches any dragged hyperlink; only claim real asset
  // cards, which always carry the asset-info payload.
  return (event.dataTransfer?.types ?? []).includes(MIME_ASSET_INFO)
}

function isAttachableDrag(event: DragEvent): boolean {
  return (
    (event.dataTransfer?.types ?? []).includes('Files') || isAssetDrag(event)
  )
}

function clearAssetDrag(): void {
  assetDragDepth = 0
  assetDragActive.value = false
}

function commitCanvasPlacement(): void {
  commitPendingCanvasPlacement(canvasStore.canvas)
}

function onPanelDragEnter(event: DragEvent): void {
  if (hostFenced.value) return
  if (!isAttachableDrag(event)) return
  assetDragDepth += 1
  assetDragActive.value = true
}

function onPanelDragLeave(): void {
  if (assetDragDepth === 0) return
  assetDragDepth -= 1
  if (assetDragDepth === 0) assetDragActive.value = false
}

function warnAttachment(message: string): void {
  toast.warning(message, { duration: 5000 })
}

function droppedAssetVerdict(asset: DroppedAsset): AgentAttachVerdict {
  const fromRef = asset.ref ? agentAttachRefVerdict(asset.ref) : 'unknown'
  return fromRef === 'unknown' ? agentAttachVerdict(asset.name) : fromRef
}

function stageAcceptedAssetCard(
  asset: DroppedAsset,
  ref: string,
  sourceKey: string
): boolean {
  if (composerStore.attachments.some((item) => item.ref === ref)) {
    notifyDuplicateAttachments([asset.name])
    return false
  }
  if (composerStore.attachments.length >= MAX_TURN_ATTACHMENTS) {
    warnAttachment(
      t('agent.attachmentCountExceeded', { count: MAX_TURN_ATTACHMENTS })
    )
    return false
  }
  const added = composerStore.addAttachment({
    id: `asset:${crypto.randomUUID()}`,
    name: asset.name,
    ref,
    sourceKey,
    previewUrl: asset.previewUrl,
    mediaUrl: asset.mediaUrl,
    mediaKind: asset.kind
  })
  if (!added) notifyDuplicateAttachments([asset.name])
  return added
}

async function attachDroppedAsset(event: DragEvent): Promise<boolean> {
  const asset = event.dataTransfer && getDroppedAsset(event.dataTransfer)
  if (!asset) {
    warnAttachment(t('agent.assetNotAttachable'))
    return false
  }

  const sourceKey = asset.ref ? `asset:${asset.ref}` : `uri:${asset.uri}`
  if (droppedAssetVerdict(asset) === 'rejected') {
    attachment.addUnsupportedAsset(asset.name, sourceKey)
    return false
  }
  if (asset.ref && asset.kind !== 'other') {
    return stageAcceptedAssetCard(asset, asset.ref, sourceKey)
  }

  const result = await attachment.addDeferredFile(
    asset.name,
    (signal) => fetchDroppedFile(asset, { signal, nameFromSource: true }),
    sourceKey
  )
  if (result === 'fetch_failed')
    warnAttachment(t('agent.assetFetchFailed', { name: asset.name }))
  return result === 'uploaded'
}

function onPanelDragOver(event: DragEvent): void {
  if (isAttachableDrag(event)) event.preventDefault()
}

async function onPanelDrop(event: DragEvent): Promise<void> {
  clearAssetDrag()
  if (hostFenced.value) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if ((event.dataTransfer?.files.length ?? 0) === 0 && isAssetDrag(event)) {
    event.preventDefault()
    void attachDroppedAsset(event).then((attached) => {
      if (attached)
        useTelemetry()?.trackAgentAttachButtonClicked({ method: 'drag_drop' })
    })
    return
  }
  const files = Array.from(event.dataTransfer?.files ?? [])
  if (files.length === 0) return
  event.preventDefault()
  if (await attachment.addFiles(files))
    useTelemetry()?.trackAgentAttachButtonClicked({ method: 'drag_drop' })
}

const agentPanelRenderStore = useAgentPanelRenderStore()
onMounted(() => agentPanelRenderStore.reach('drawn'))

watch(
  () => agentPanelStore.pendingNodeAsk,
  (ask) => {
    if (!ask) return
    agentPanelStore.pendingNodeAsk = null
    nodeAskQueue.push(ask)
    void drainNodeAskQueue()
  },
  { immediate: true }
)
</script>

<template>
  <AgentGraphActivityBar
    :canvas="canvasStore.canvas"
    :graph="canvasStore.currentGraph"
  />
  <div
    id="agent-panel-root"
    class="agent-scope relative size-full"
    @pointerdown.capture="commitCanvasPlacement"
    @focusin="commitCanvasPlacement"
    @dragenter="onPanelDragEnter"
    @dragleave="onPanelDragLeave"
    @dragover="onPanelDragOver"
    @drop="onPanelDrop"
  >
    <input
      ref="fileInput"
      type="file"
      :accept="AGENT_ATTACH_ACCEPT"
      multiple
      class="hidden"
      data-testid="agent-file-input"
      @change="onFilesPicked"
    />
    <AgentPanel
      :greeting="proactive.greeting.value"
      :entries
      :editable-turn-id="editableTurnId"
      :answering-ask-ids="answeringAskIds"
      :user-name="userName"
      :streaming="isStreaming"
      :submitting="isSending || status === 'thinking'"
      :can-attach="true"
      :can-open-assets="!isBuilderMode"
      :is-maximized="agentPanelStore.isMaximized"
      :history-groups="historyGroups"
      :select-history="onSelectHistory"
      :current-chat-ready="currentChatReady"
      :opening-workflow-name="openingWorkflowName"
      :landing="landing"
      :session-id="threadId"
      :chat-key="chatDrafts.draftKey.value"
      :custom-title="
        history.titleFor(threadId) ??
        historyGroups.current.find((session) => session.id === threadId)
          ?.title ??
        (threadId === null
          ? provisionalTitles.get(conversationStore.activeBlankChatId)
          : undefined)
      "
      :selection-tags="selectionTags"
      :has-node-selection-mode-addition="hasNodeSelectionModeAddition"
      :node-reference-disabled-reason="nodeReferenceDisabledReason"
      :select-workflow-reference="onSelectWorkflowReference"
      :saving-reference="savingReferenceForCurrentDraft"
      :available-workflows="availableWorkflowReferences"
      :editable-workflow-id="editableWorkflowId"
      :active-tab="selectedTargetTab"
      :visible-tab-path="workflowStore.activeWorkflow?.path ?? null"
      :workflow-detached="workflowDetached"
      :target-restoring="
        agentPanelStore.canRestoreWorkflow ||
        (threadId !== null && history.activeId !== threadId)
      "
      :target-unavailable="agentPanelStore.targetUnavailable"
      :canvas-empty-after-turn="canvasEmptyAfterTurn"
      :deriving-workflow="attachment.derivingWorkflow.value"
      :get-mention-nodes="mentionableNodes"
      :paywall-presentation="paywallPresentation"
      :credits-exhausted="showStandingPaywall"
      :blocked="hostFenced"
      :sync-retry-available="
        crdtStatus.terminal === 'retry_exhausted' ||
        crdtStatus.terminal === 'timeout'
      "
      :retry-blocked="savingReferenceForCurrentDraft"
      :free-use-placement="freeUsePlacement"
      :show-agent-cost-notice="showAgentCostNotice"
      @free-use-notice="onFreeUseNotice"
      @send="handleComposerSend"
      @stop="onStop"
      @attach="onAttach"
      @attach-files="onAttachFiles"
      @remove-attachment="attachment.cancelUpload"
      @open-assets="onOpenAssets"
      @select-nodes="onSelectNodes"
      @remove-tag="onRemoveSelectionTag"
      @mention-pick="onMentionPick"
      @request-workflow-references="onRequestWorkflowReferences"
      @remove-workflow-reference="composerStore.removeWorkflowReference"
      @feedback="onFeedback"
      @answer-ask="onAnswerAsk"
      @approval-shown="onApprovalShown"
      @open-workflow="onOpenApprovalWorkflow"
      @open-reference-workflow="onNavigateToReferenceWorkflow"
      @show-target="onShowTarget"
      @paywall-action="onPaywallAction"
      @retry-pending="onRetryPendingSend"
      @delete-pending="onDeletePendingSend"
      @standing-paywall-shown="onStandingPaywallShown"
      @retry-sync="retrySubscription"
      @new-chat="onNewChat"
      @retry-landing="onRetryFollow"
      @start-tour="restartCoach"
      @toggle-size="agentPanelStore.toggleMaximize()"
      @close="onClosePanel"
      @open-history="onOpenHistory"
      @delete-history="onDeleteHistory"
      @rename-history="onRenameHistory"
      @rename-chat="onRenameChat"
      @copy-history="onCopyMarkdown"
    >
      <template #panelNotice>
        <AgentHostFenceNotice
          v-if="hostFenceMessage"
          :message="hostFenceMessage"
          class="mx-4 mt-3"
        />
      </template>
      <template v-if="isCrdtDevPanelEnabled" #instrument>
        <CrdtDevPanel
          v-model:level="crdtLogLevel"
          :status="crdtStatus"
          :snapshot="crdtDebugSnapshot"
        />
      </template>
      <template #composerNotice>
        <AgentErrorReportUnavailableNotice
          :visible="composerStore.errorReportMissing"
        />
        <AgentCreditTransitionNotice
          v-if="showCreditTransitionNotice"
          data-testid="agent-credit-transition-notice"
          @shown="onCreditTransitionNoticeShown"
          @dismiss="onDismissCreditTransitionNotice"
        />
        <AgentLowAllowanceNotice
          :visible="showLowAllowanceNotice"
          data-testid="agent-low-allowance-notice"
          :remediation="lowAllowanceRemediation"
          @action="onPaywallAction($event, 'low_allowance')"
          @shown="onLowAllowanceNoticeShown"
          @dismiss="onDismissLowAllowanceNotice"
        />
      </template>
    </AgentPanel>
    <div
      v-if="assetDragActive"
      role="status"
      class="pointer-events-none absolute inset-2 z-20 flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed bg-secondary/90 p-4 font-inter text-sm/5 text-foreground"
    >
      <i
        aria-hidden="true"
        class="icon-[lucide--upload] size-8 text-muted-foreground"
      />
      <span>{{ t('agent.dragAndDropAssets') }}</span>
    </div>
    <OnboardingCoach
      v-if="consentAccepted && onboardingKey && coachDeferredBy === null"
      :key="onboardingKey"
      ref="coachRef"
      :steps="coachSteps"
      :storage-key="onboardingKey"
    />
  </div>
</template>
