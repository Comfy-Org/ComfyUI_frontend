import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type {
  AgentErrorMetadata,
  AgentWorkflowBindSource,
} from '@comfyorg/telemetry/types'
import { storeToRefs } from 'pinia'
import { toRaw } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTabActivityStore } from '@/platform/workflow/management/stores/workflowTabActivityStore'
import { blankGraph } from '@/scripts/defaultGraph'
import { hasUnsyncedHumanOps } from '@/workbench/extensions/agent/crdt/unsyncedHumanOps'
import type {
  AgentActiveTabData,
  TurnId,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { toTurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentOpenChatsStore } from '@/workbench/extensions/agent/stores/agent/agentOpenChatsStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import type { TurnOrigin, WorkflowTurnContext } from './useAgentSession'
import { trackAgentError } from './useAgentSession'
import type { useAgentWorkflowResolver } from './useAgentWorkflowResolver'
import type { useAgentWorkflowSelection } from './useAgentWorkflowSelection'

const CREATING_TAB_MIN_DURATION_MS = 500
// Opens at the template's view so the follower's first nodes land on screen.
const agentTabGraph: ComfyWorkflowJSON = {
  ...blankGraph,
  extra: { ds: { offset: [0, 0], scale: 1 } },
}

/**
 * Warnings and telemetry for an Agent workflow that could not be opened.
 * Shared by workflow selection and navigation.
 */
export function useAgentWorkflowOpenNotices() {
  const { t } = useI18n()
  const toast = useToast()
  const agentPanelStore = useAgentPanelStore()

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
    uiTreatment: AgentErrorMetadata['ui_treatment'],
  ): void {
    trackAgentError('workflow_open_failed', 'post_acceptance', uiTreatment, {
      retryable: false,
    })
  }

  return {
    warnWorkflowUnavailable,
    warnRestoreFailed,
    trackWorkflowOpenFailure,
  }
}

type WorkflowNavigationResolver = Pick<
  ReturnType<typeof useAgentWorkflowResolver>,
  | 'cloudIdFor'
  | 'storedWorkflowFor'
  | 'storedDocumentWorkflowFor'
  | 'openWorkflowFor'
  | 'boundOrOpenWorkflowFor'
  | 'refreshCloudWorkflowIds'
>

type WorkflowNavigationSelection = Pick<
  ReturnType<typeof useAgentWorkflowSelection>,
  'restoreTarget' | 'adoptTarget'
>

interface WorkflowNavigationSession {
  threadId: () => string | null
  boundWorkflowId: () => string | null
  bindWorkflow: (workflowId: string) => void
  reportWorkflowBound: (
    workflowId: string,
    previousWorkflowId: string | null,
    source: AgentWorkflowBindSource,
    targetThreadId?: string,
  ) => void
}

interface AgentWorkflowNavigationOptions {
  resolver: WorkflowNavigationResolver
  selection: WorkflowNavigationSelection
  notices: ReturnType<typeof useAgentWorkflowOpenNotices>
  session: WorkflowNavigationSession
  originWorkflow: (origin?: TurnOrigin) => ComfyWorkflow | undefined
  canResumeHeldWorkflow: (workflowId: string) => boolean
  surfaceError: (details: string) => void
}

interface ActiveTabActivation {
  stale: () => boolean
  ownsSession: () => boolean
  showTurnOn: (tab: ComfyWorkflow) => void
  takeTarget: (tab: ComfyWorkflow) => void
}

function agentTabFilename(name: string | undefined): string | undefined {
  const cleaned = Array.from(
    (name ?? '')
      .replace(/[/\\\p{Cc}]/gu, '-')
      .replace(/\.json$/i, '')
      .trim()
      .replace(/^\.+/, ''),
  )
    .slice(0, 80)
    .join('')
    .replace(/^[\s.]+/u, '')
    .trim()
  return cleaned.length === 0 ? undefined : `${cleaned}.json`
}

/**
 * Owns the commands that open, restore, adopt and activate an Agent
 * workflow tab, and the ordering that keeps a superseded command from
 * landing.
 */
export function useAgentWorkflowNavigation({
  resolver,
  selection,
  notices,
  session,
  originWorkflow,
  canResumeHeldWorkflow,
  surfaceError,
}: AgentWorkflowNavigationOptions) {
  const agentPanelStore = useAgentPanelStore()
  const conversationStore = useAgentConversationStore()
  const bindingStore = useAgentWorkflowTabBindingStore()
  const workflowStore = useWorkflowStore()
  const workflowService = useWorkflowService()
  const openChats = useAgentOpenChatsStore()
  const tabActivity = useWorkflowTabActivityStore()
  const { selectedWorkflow: selectedTarget } = storeToRefs(agentPanelStore)
  const { activeTurnId: conversationTurnId } = storeToRefs(conversationStore)
  const {
    cloudIdFor,
    storedWorkflowFor,
    storedDocumentWorkflowFor,
    openWorkflowFor,
    boundOrOpenWorkflowFor,
    refreshCloudWorkflowIds,
  } = resolver
  const { warnWorkflowUnavailable, trackWorkflowOpenFailure } = notices
  const { bindWorkflow, reportWorkflowBound } = session

  function adoptTurnWorkflow(
    workflowId: string,
    sent: WorkflowTurnContext | undefined,
    previousWorkflowId: string | null,
    adoptedThreadId?: string,
    turnId?: TurnId,
  ): void {
    if (sent === undefined) return
    if (isUnshownResultWorkflow(workflowId, sent)) {
      openResultTab(workflowId, turnId, adoptedThreadId ?? session.threadId())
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
        adoptedThreadId,
      )
    }
  }

  function openResultTab(
    workflowId: string,
    turnId: TurnId | undefined,
    sendingThreadId: string | null,
  ): void {
    if (turnId === undefined) return
    void enqueueResultTab({
      workflow_id: workflowId,
      thread_id: sendingThreadId ?? undefined,
      message_id: turnId,
    })
  }

  function isUnshownResultWorkflow(
    workflowId: string,
    sent: WorkflowTurnContext,
  ): boolean {
    return (
      sent.id !== undefined &&
      sent.id !== workflowId &&
      bindingStore.tabPathFor(workflowId) === undefined &&
      storedWorkflowFor(workflowId) === null
    )
  }

  async function restoreAndBind(
    workflowId: string | undefined,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    const { ready, committedWorkflowId } = await selection.restoreTarget(
      workflowId,
      isCurrent,
    )
    if (committedWorkflowId === null || !isCurrent()) return ready
    bindRestoredWorkflow(committedWorkflowId)
    return ready
  }

  function bindRestoredWorkflow(workflowId: string): void {
    if (hasUnsyncedHumanOps(workflowId) && !canResumeHeldWorkflow(workflowId))
      return
    if (session.boundWorkflowId() !== workflowId) bindWorkflow(workflowId)
  }

  function adoptFollowedWorkflow(
    workflow: ComfyWorkflow,
    workflowId: string,
  ): void {
    selection.adoptTarget(workflow, workflowId)
    bindRestoredWorkflow(workflowId)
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
    serverWorkflowId: string | undefined,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    const threadId = conversationStore.threadId
    const workflowId =
      (threadId === null
        ? undefined
        : bindingStore.workflowCarrying(threadId)) ?? serverWorkflowId
    const restoring = agentPanelStore.canRestoreWorkflow
    const ready = await restoreAndBind(workflowId, isCurrent)
    if (ready && restoring && workflowId !== undefined)
      adoptRestoredWorkflowTab(workflowId)
    return ready
  }

  let activeTabGeneration = 0
  let activeTabsDisposed = false
  let activeTabChain: Promise<void> = Promise.resolve()

  function enqueueActiveTab(data: AgentActiveTabData): Promise<boolean> {
    const generation = ++activeTabGeneration
    const chat = data.thread_id ?? session.threadId()
    return chainActiveTab(data, {
      stale: () => generation !== activeTabGeneration,
      ownsSession: () => session.threadId() === chat,
    })
  }

  function enqueueResultTab(data: AgentActiveTabData): Promise<boolean> {
    const boundAtEnqueue = session.boundWorkflowId()
    return chainActiveTab(data, {
      stale: () => activeTabsDisposed,
      ownsSession: () =>
        data.thread_id === session.threadId() &&
        (session.boundWorkflowId() === boundAtEnqueue ||
          session.boundWorkflowId() === data.workflow_id),
    })
  }

  function chainActiveTab(
    data: AgentActiveTabData,
    lifetime: Pick<ActiveTabActivation, 'stale' | 'ownsSession'>,
  ): Promise<boolean> {
    const turnId =
      data.message_id === undefined
        ? conversationTurnId.value
        : toTurnId(data.message_id)
    const tracking = toRaw(agentPanelStore.targetTracking)
    const takeTarget = (tab: ComfyWorkflow) => {
      if (
        tracking.mode === 'retained' &&
        data.thread_id === session.threadId() &&
        toRaw(agentPanelStore.targetTracking) === tracking
      ) {
        agentPanelStore.setWorkflowTarget(tab)
        if (turnId !== null)
          conversationStore.recordThreadWorkflow(
            data.thread_id,
            data.workflow_id,
          )
      }
    }
    const result = activeTabChain.then(() =>
      activateAgentTab(data, {
        ...lifetime,
        showTurnOn: (tab) => {
          if (turnId !== null)
            conversationStore.moveTurnToTab(turnId, tab.instanceId)
        },
        takeTarget,
      }),
    )
    activeTabChain = result.then(() => undefined)
    return result
  }

  /** Stops queued and in-flight tab activations from landing. */
  function dispose(): void {
    ++activeTabGeneration
    activeTabsDisposed = true
  }

  /**
   * A Save As copy keeps its source's chat under the source's ID. Binding the
   * copy's own ID to that path would drop the record that carries the chat.
   */
  function carriesSaveAsChat(tab: ComfyWorkflow, workflowId: string): boolean {
    const carrier = bindingStore.saveAsCarrierFor(tab)
    return carrier !== undefined && carrier !== workflowId
  }

  /** Binds `workflowId` to `tab`, or routes it there when a Save As copy carries the chat. */
  function bindOrRouteCopy(workflowId: string, tab: ComfyWorkflow): void {
    if (carriesSaveAsChat(tab, workflowId))
      bindingStore.routeSaveAsCopy(tab, workflowId)
    else bindingStore.bind(workflowId, tab.path)
  }

  async function navigateToReferenceWorkflow(
    workflowId: string,
  ): Promise<void> {
    try {
      let target = openWorkflowFor(workflowId)
      if (target === null) {
        await Promise.all([
          refreshCloudWorkflowIds(),
          workflowStore.syncWorkflows(),
        ])
        target = storedDocumentWorkflowFor(workflowId)
      }
      if (target === null || !(await workflowService.openWorkflow(target))) {
        warnWorkflowUnavailable()
        return
      }
      if (!bindingStore.followsSaveAs(workflowId))
        bindOrRouteCopy(workflowId, target)
    } catch {
      warnWorkflowUnavailable()
    }
  }

  async function showTarget(
    isNavigationCurrent: () => boolean = () => true,
    warnOpenFailed: () => void = warnWorkflowUnavailable,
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

  const unnamedAgentTabs = new WeakMap<ComfyWorkflow, string>()

  async function applyAnnouncedTabName(
    tab: ComfyWorkflow,
    name: string | undefined,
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
        errorType: 'agent_workflow_tab_rename_failed',
      })
    }
  }

  function showAgentTab(
    tab: ComfyWorkflow,
    activate: boolean,
  ): Promise<boolean> {
    if (activate) return workflowService.openWorkflow(tab)
    workflowStore.openWorkflowsInBackground({ right: [tab.path] })
    return Promise.resolve(true)
  }

  async function activateAgentTab(
    data: AgentActiveTabData,
    activation: ActiveTabActivation,
  ): Promise<boolean> {
    const previousWorkflowId = session.boundWorkflowId()
    if (activation.stale()) return false
    try {
      const bound = boundOrOpenWorkflowFor(data.workflow_id)
      return bound
        ? await activateExistingAgentTab(
            data,
            bound,
            previousWorkflowId,
            activation,
          )
        : await createAndActivateAgentTab(data, previousWorkflowId, activation)
    } catch (error) {
      return failActivation(error, data, activation)
    } finally {
      tabActivity.setCreating(false)
    }
  }

  function failActivation(
    error: unknown,
    data: AgentActiveTabData,
    { stale, ownsSession }: ActiveTabActivation,
  ): false {
    if (stale()) return false
    if (ownsSession()) bindWorkflow(data.workflow_id)
    reportError(error, {
      surface: 'agent',
      errorType: 'agent_workflow_open_failed',
    })
    surfaceError(error instanceof Error ? error.message : String(error))
    trackWorkflowOpenFailure('error_overlay')
    return false
  }

  async function tryShowAgentTab(
    tab: ComfyWorkflow,
    activate: boolean,
  ): Promise<{ opened: boolean } | { error: unknown }> {
    try {
      return { opened: await showAgentTab(tab, activate) }
    } catch (error) {
      return { error }
    }
  }

  async function activateExistingAgentTab(
    data: AgentActiveTabData,
    bound: ComfyWorkflow,
    previousWorkflowId: string | null,
    { stale, ownsSession, showTurnOn, takeTarget }: ActiveTabActivation,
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
    bindOrRouteCopy(data.workflow_id, bound)
    showTurnOn(bound)
    if (ownsSession()) {
      takeTarget(bound)
      bindWorkflow(data.workflow_id)
      reportWorkflowBound(data.workflow_id, previousWorkflowId, 'active_tab')
    }
    useTelemetry()?.trackAgentWorkflowApplied({
      workflow_id: data.workflow_id,
      target: 'active_tab_switch',
    })
    return true
  }

  async function createAndActivateAgentTab(
    data: AgentActiveTabData,
    previousWorkflowId: string | null,
    activation: ActiveTabActivation,
  ): Promise<boolean> {
    const { stale, ownsSession, showTurnOn, takeTarget } = activation
    const creatingStartedAt = Date.now()
    tabActivity.setCreating(true)
    const remainingCreatingTime =
      CREATING_TAB_MIN_DURATION_MS - (Date.now() - creatingStartedAt)
    if (remainingCreatingTime > 0)
      await new Promise((resolve) => setTimeout(resolve, remainingCreatingTime))
    if (stale()) return false
    const tab = workflowStore.createNewTemporary(
      agentTabFilename(data.name),
      agentTabGraph,
    )
    tabActivity.setCreating(false)
    const shown = await tryShowAgentTab(tab, ownsSession())
    if ('error' in shown) {
      await workflowService.closeWorkflow(tab, { warnIfUnsaved: false })
      return failActivation(shown.error, data, activation)
    }
    if (stale() || !shown.opened) {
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
      target: 'active_tab_open',
    })
    return true
  }

  return {
    adoptTurnWorkflow,
    restoreThreadWorkflow,
    adoptFollowedWorkflow,
    adoptRestoredWorkflowTab,
    enqueueActiveTab,
    navigateToReferenceWorkflow,
    showTarget,
    dispose,
  }
}
