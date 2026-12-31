import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import type { PromptError } from '@comfyorg/api-client/types'
import { getWorkflowMode } from '@comfyorg/graph-model/appMode'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { ComfyApiWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { normalizeExecutionTriggerSource } from '@comfyorg/telemetry/types'
import type {
  ExecutionContext,
  QueuedExecutionSnapshot,
  WorkflowExecutionContext,
  WorkflowExecutionIntent,
  WorkflowQueueIntent,
} from '@comfyorg/telemetry/types'

import { useToast } from '@/components/ui/toast/toastStore'
import { partnerNodesIn } from '@/composables/node/usePartnerNodesInGraph'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  getGraphLoadGeneration,
  isGraphLoading,
} from '@/core/graph/graphLoadState'
import { applyPromotedWidgetControl } from '@/core/graph/subgraph/promotedWidgetControl'
import { t } from '@/i18n'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { isDesktopHostSignedIn } from '@/platform/auth/desktopHost/desktopHostSession'
import { queueAuthToken } from '@/platform/auth/partnerNode/partnerNodeQueueToken'
import { partnerRunGateBlocksAutoQueue } from '@/platform/auth/partnerNode/usePartnerNodesRunGate'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import {
  showBudgetCheckUnavailableDialog,
  showOwnerBudgetRefusalDialog,
  trackMemberBudgetRefusalViewed,
} from '@/platform/billing/budgetRefusalDialog'
import { useAccountPreconditionDialog } from '@/platform/billing/subscription/composables/useAccountPreconditionDialog'
import { isCloud } from '@/platform/distribution/types'
import { lineageWorkflowPath } from '@/platform/queue/submission/lineageWorkflowPath'
import {
  currentProjectId,
  isAbortError,
  isProjectChangedAbort,
} from '@/platform/remote/ingest/selectedProject'
import { refreshFreeTierBalance } from '@/platform/remoteConfig/refreshRemoteConfig'
import { useSettingStore } from '@/platform/settings/settingStore'
import {
  forwardDesktopRunImageOutput,
  getDesktopRunImageOutputBridge,
  isDesktopRunImageOutputHost,
} from '@/platform/telemetry/desktopRunImageOutput'
import {
  canObserveVisibleRunImage,
  runImageOutput,
} from '@/platform/telemetry/runImageOutput'
import type { RunImageOutputAttempt } from '@/platform/telemetry/runImageOutput'
import {
  getExecutionContext,
  getQueuedExecutionSnapshot,
} from '@/platform/telemetry/utils/getExecutionContext'
import { toWorkflowExecutionContext } from '@/platform/telemetry/utils/workflowExecutionContext'
import { workspaceRunEntry } from '@/platform/telemetry/workspaceRunEntry'
import { isEmbeddedChatNode } from '@/platform/workflow/execution/embeddedChatNode'
import { promptBuildErrorFingerprint } from '@/platform/workflow/execution/promptBuildErrorFingerprint'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import {
  promptErrorHasLockedCredits,
  promptErrorNeedsGoogleSignIn,
  isBudgetCheckUnavailable,
  ownerBudgetRefusal,
  promptRefusalPrecondition,
  resolveAccountPrecondition,
  retryAfterSeconds,
  servedRunRefusal,
  withRefusalReason,
} from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { rescanAndSurfaceMissingNodes } from '@/platform/workflowErrors/nodeReplacement/missingNodeScan'
import { handledDefaultProjectRunNotPermitted } from '@/platform/workspace/defaultProjectRunNotPermitted'
import { handledDeploymentNotPermitted } from '@/platform/workspace/deploymentNotPermittedRun'
import {
  handledReleaseChange,
  loadedReleaseId,
} from '@/platform/workspace/loadedRelease'
import { handledNotRunningDeployment } from '@/platform/workspace/notRunningDeploymentRun'
import { projectWorkflowRunIds } from '@/platform/workspace/projects/projectWorkflowRegistry'
import { heldForCustomBuild } from '@/platform/workspace/runNeedsCustomBuild'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { useDialogService } from '@/services/dialogService'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useExecutionStore } from '@/stores/executionStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import type { ComfyApp, QueuePromptOptions } from '@/types/comfy'
import { normalizePromptError } from '@/utils/executionErrorUtil'
import {
  collectAllNodes,
  getExecutionIdByNode,
  isExecutionPathActive,
  mapUniqueNodes,
} from '@/utils/graphTraversalUtil'
import { executeWidgetsCallback } from '@/utils/litegraphUtil'

function ordinaryRunWithoutChat(
  output: ComfyApiWorkflow,
  requested: NodeExecutionId[] | undefined,
) {
  const blocked = new Set(
    Object.keys(output).filter((id) =>
      isEmbeddedChatNode(output[id].class_type),
    ),
  )
  if (!blocked.size) return undefined
  const consumers = new Map<string, string[]>()
  for (const [id, { inputs }] of Object.entries(output)) {
    for (const value of Object.values(inputs)) {
      if (
        !Array.isArray(value) ||
        value.length !== 2 ||
        !Number.isInteger(value[1])
      )
        continue
      const source = String(value[0])
      const destinations = consumers.get(source)
      if (destinations) destinations.push(id)
      else consumers.set(source, [id])
    }
  }
  for (const id of blocked)
    for (const consumer of consumers.get(id) ?? []) blocked.add(consumer)
  const remaining = Object.entries(output).filter(([id]) => !blocked.has(id))
  const targets = requested?.length
    ? requested.filter((id) => !blocked.has(id))
    : undefined
  const { getNodeDefByName } = useNodeDefStore()
  return {
    targets,
    output: Object.fromEntries(remaining),
    hasOutputs: targets
      ? targets.length > 0
      : remaining.some(
          ([, node]) =>
            getNodeDefByName(node.class_type)?.output_node !== false,
        ),
  }
}

function hasQueueingGraphReloadedInPlace(
  graph: LGraph,
  queueingGraphGeneration: number,
): boolean {
  return (
    isGraphLoading(graph) ||
    getGraphLoadGeneration(graph) !== queueingGraphGeneration
  )
}

interface QueueingScope {
  queueingWorkflowKey: string | undefined
  queueingGraph: LGraph
  queueingGraphGeneration: number
  queueingProjectId: string | undefined
}

function hasQueueingScopeChanged(
  rootGraph: LGraph,
  {
    queueingWorkflowKey,
    queueingGraph,
    queueingGraphGeneration,
  }: QueueingScope,
): boolean {
  const currentWorkflow = useWorkspaceStore().workflow.activeWorkflow as
    | ComfyWorkflow
    | undefined
  return (
    (currentWorkflow?.instanceId ?? currentWorkflow?.path) !==
      queueingWorkflowKey ||
    rootGraph !== queueingGraph ||
    hasQueueingGraphReloadedInPlace(queueingGraph, queueingGraphGeneration)
  )
}

function servedBudgetRefusal(error: unknown): PromptExecutionError | undefined {
  const { flags } = useFeatureFlags()
  return isCloud &&
    flags.billingNewUxEnabled &&
    flags.workspaceBudgetsHardCapsEnabled &&
    error instanceof PromptExecutionError
    ? error
    : undefined
}

function servedOwnerBudgetRefusal(error: unknown) {
  const refusal = servedBudgetRefusal(error)
  return refusal && ownerBudgetRefusal(refusal.response)
}

function servedBudgetCheckOutage(error: unknown): number | undefined {
  const refusal = servedBudgetRefusal(error)
  return refusal && isBudgetCheckUnavailable(refusal.response)
    ? retryAfterSeconds(refusal.retryAfter)
    : undefined
}

function servedRefusal(error: unknown): unknown {
  const { flags } = useFeatureFlags()
  if (!flags.billingNewUxEnabled) return undefined
  return error instanceof PromptExecutionError
    ? servedRunRefusal(error.response, {
        readsBudgetCaps: flags.workspaceBudgetsHardCapsEnabled,
      })
    : undefined
}

function unshapedPromptFailure(
  error: PromptExecutionError,
): PromptError | null {
  if (Object.keys(error.response.node_errors ?? {}).length > 0) return null
  return {
    type: 'server_error',
    message: error.toString() || `HTTP ${error.status ?? 'error'}`,
    details: '',
  }
}

function withCloudRefusalReason(promptError: PromptError, error: unknown) {
  return isCloud
    ? withRefusalReason(promptError, servedRefusal(error))
    : promptError
}

function refusedBeforeQueueing(
  batchCount: number,
  { intent, submission }: QueuePromptOptions,
): boolean {
  if (submission && (batchCount !== 1 || !api.clientId)) {
    submission.settle('rejected')
    return true
  }
  return (
    intent?.trigger_source === 'auto_queue' && partnerRunGateBlocksAutoQueue()
  )
}

function heldBeforeQueueing(
  { intent, queueNodeIds, submission }: QueuePromptOptions,
  graph: LGraph,
): boolean {
  if (submission) return false
  let chatMayPrune: boolean | undefined
  return heldForCustomBuild(intent, queueNodeIds, (nodeId) => {
    chatMayPrune ??= collectAllNodes(graph, (node) =>
      isEmbeddedChatNode(node.type),
    ).some((node) => {
      const executionId = getExecutionIdByNode(graph, node)
      return executionId !== null && isExecutionPathActive(graph, executionId)
    })
    if (chatMayPrune) return false
    return nodeId === undefined || isExecutionPathActive(graph, nodeId)
  })
}

function refusedAfterChatPruning(
  ordinaryRun: ReturnType<typeof ordinaryRunWithoutChat>,
  output: ComfyApiWorkflow,
  intent: WorkflowQueueIntent | undefined,
  queueNodeIds: NodeExecutionId[] | undefined,
): boolean {
  if (ordinaryRun && !ordinaryRun.hasOutputs) {
    useToast().warning(t('chat.useSend'))
    return true
  }
  if (!ordinaryRun) return false
  return heldForCustomBuild(
    intent,
    queueNodeIds,
    (nodeId) => nodeId === undefined || nodeId in output,
  )
}

function isActiveSaveImage(node: LGraphNode): boolean {
  return node.comfyClass === 'SaveImage' && node.mode === LGraphEventMode.ALWAYS
}

function startRunImageOutput(
  batchCount: number,
  options: QueuePromptOptions,
  graph: LGraph,
  workflow: ComfyWorkflow | undefined,
): RunImageOutputAttempt | undefined {
  const telemetry = useTelemetry()
  const desktopHost = isDesktopRunImageOutputHost()
  const localDesktop = desktopHost && !isCloud
  const emit = localDesktop
    ? forwardDesktopRunImageOutput
    : telemetry?.trackRunImageOutput.bind(telemetry)
  if (
    !emit ||
    !canObserveVisibleRunImage() ||
    (desktopHost && !getDesktopRunImageOutputBridge()) ||
    batchCount !== 1 ||
    options.intent?.trigger_source !== 'button' ||
    options.queueNodeIds?.length ||
    options.submission ||
    getWorkflowMode(workflow) !== 'graph' ||
    !useSettingStore().get('Comfy.VueNodes.Enabled') ||
    !graph._nodes.some(isActiveSaveImage)
  )
    return

  const workspaceAttribution = localDesktop
    ? undefined
    : workspaceRunEntry.forRun(workflow?.instanceId, graph)
  return runImageOutput.start(
    isCloud ? 'cloud' : 'local',
    workspaceAttribution
      ? (metadata) => emit({ ...metadata, ...workspaceAttribution })
      : emit,
    options.runImageClickedAt,
  )
}

function createBatchBalanceRefresh(isCurrent: () => boolean) {
  let inFlight = false
  let queued = false

  return function refresh() {
    if (!isCurrent()) return
    if (inFlight) {
      queued = true
      return
    }
    inFlight = true
    void refreshFreeTierBalance(isCurrent).finally(() => {
      inFlight = false
      if (!queued) return
      queued = false
      refresh()
    })
  }
}

export class QueueSubmission {
  private queueItems: (QueueingScope & {
    number: number
    batchCount: number
    requestId: number
    queueNodeIds?: NodeExecutionId[]
    workflowQueueIntent?: WorkflowQueueIntent
    submission?: QueuePromptOptions['submission']
    imageRun?: RunImageOutputAttempt
    executionSnapshot?: QueuedExecutionSnapshot | null
  })[] = []
  private nextQueueRequestId = 1
  private processingQueue = false

  constructor(private readonly app: ComfyApp) {}

  async queuePrompt(
    number: number,
    batchCount: number,
    optionsOrQueueNodeIds: QueuePromptOptions | NodeExecutionId[],
  ): Promise<boolean> {
    const options = Array.isArray(optionsOrQueueNodeIds)
      ? { queueNodeIds: optionsOrQueueNodeIds }
      : optionsOrQueueNodeIds
    const { queueNodeIds, intent } = options
    const queueingWorkflow = useWorkspaceStore().workflow.activeWorkflow as
      | ComfyWorkflow
      | undefined
    const queueingGraph = queueingWorkflow?.graph ?? this.app.rootGraph
    const queueingRootGraphId = toRootGraphId(queueingGraph.id)
    const imageRun = startRunImageOutput(
      batchCount,
      options,
      queueingGraph,
      queueingWorkflow,
    )
    if (
      refusedBeforeQueueing(batchCount, options) ||
      heldBeforeQueueing(options, queueingGraph)
    ) {
      imageRun?.rejectSubmission()
      return false
    }
    let executionSnapshot: QueuedExecutionSnapshot | null = null
    try {
      executionSnapshot = getQueuedExecutionSnapshot({
        workflow: queueingWorkflow,
        modeOverride: getWorkflowMode(queueingWorkflow),
      })
    } catch (error) {
      reportError(error, {
        surface: 'graph',
        errorType: 'warning_queued_execution_snapshot_failed',
        level: 'warning',
      })
    }
    const requestId = this.nextQueueRequestId++
    this.queueItems.push({
      number,
      batchCount,
      queueNodeIds,
      requestId,
      workflowQueueIntent: intent,
      submission: options.submission,
      queueingWorkflowKey:
        queueingWorkflow?.instanceId ?? queueingWorkflow?.path,
      queueingGraph,
      queueingGraphGeneration: getGraphLoadGeneration(queueingGraph),
      queueingProjectId: currentProjectId(),
      imageRun,
      executionSnapshot,
    })
    api.dispatchCustomEvent('promptQueueing', {
      requestId,
      batchCount,
    })

    if (this.processingQueue) {
      return false
    }

    this.processingQueue = true
    const executionStore = useExecutionStore()
    const executionErrorStore = useExecutionErrorStore()
    const telemetry = useTelemetry()
    executionErrorStore.clearRunErrors(queueingRootGraphId, {
      keepNodeWarnings: true,
    })
    let queueResultOverride: boolean | null = null

    let activeSubmission: QueuePromptOptions['submission']
    let activeImageRun: RunImageOutputAttempt | undefined
    try {
      const teamWorkspaceStore = useTeamWorkspaceStore()
      try {
        await teamWorkspaceStore.waitForWorkspaceSwitch()
      } catch (error) {
        useDialogService().showErrorDialog(error, {
          title: t('errorDialog.promptExecutionError'),
          reportType: 'promptExecutionError',
        })
        for (const item of this.queueItems.splice(0)) {
          item.submission?.settle('rejected')
          item.imageRun?.rejectSubmission()
        }
        this.processingQueue = false
        return false
      }
      const auth = useAuthStore()
      const submittingUserId = auth.userId
      const submittingIdentity = teamWorkspaceStore.identityGeneration
      const workspaceIdBeforeAuthentication =
        teamWorkspaceStore.activeWorkspaceId
      const workspaceGenerationBeforeAuthentication =
        teamWorkspaceStore.workspaceTransitionGeneration
      const workspaceAuthToken = await auth.getWorkspaceAuthToken()
      const executionWorkspaceId = teamWorkspaceStore.activeWorkspaceId
      const executionWorkspaceGeneration =
        teamWorkspaceStore.workspaceTransitionGeneration
      const comfyOrgAuthToken = await queueAuthToken(
        workspaceAuthToken,
        executionWorkspaceId,
      )
      const workspaceChangedWhileAuthenticating =
        (workspaceIdBeforeAuthentication !== executionWorkspaceId ||
          workspaceGenerationBeforeAuthentication !==
            executionWorkspaceGeneration) &&
        (isCloud || workspaceIdBeforeAuthentication !== null)
      const desktopHostAuth = isDesktopHostSignedIn()
      const comfyOrgApiKey = desktopHostAuth
        ? null
        : useApiKeyAuthStore().getApiKey()
      const isApiKeySessionExecution =
        !desktopHostAuth &&
        !useAuthStore().currentUser &&
        !useAuthStore().sessionOnlyUser &&
        useApiKeyAuthStore().isAuthenticated
      // A local run only needs the account token for partner nodes; a stale
      // workspace sign-in must not block a local-only workflow.
      const hasPartnerNodes = this.queueItems.some(
        ({ queueingGraph }) => partnerNodesIn(queueingGraph).length > 0,
      )
      if (
        (isCloud || hasPartnerNodes) &&
        executionWorkspaceId &&
        !comfyOrgAuthToken &&
        !isApiKeySessionExecution
      ) {
        reportError(new Error('Run refused: no account token for workspace'), {
          surface: 'auth',
          errorType: 'queue_refused_missing_account_token',
          level: 'warning',
          sentryMode: 'once_per_page',
          tags: { hasPartnerNodes, desktopHostAuth },
        })
        useDialogService().showErrorDialog(
          new Error(t('toastMessages.userNotAuthenticated')),
          {
            title: t('errorDialog.promptExecutionError'),
            reportType: 'promptExecutionError',
          },
        )
        for (const item of this.queueItems.splice(0)) {
          item.submission?.settle('rejected')
          item.imageRun?.rejectSubmission()
        }
        this.processingQueue = false
        return false
      }

      const refreshBalance = createBatchBalanceRefresh(
        () =>
          isCloud &&
          Boolean(submittingUserId) &&
          auth.userId === submittingUserId &&
          teamWorkspaceStore.identityGeneration === submittingIdentity &&
          teamWorkspaceStore.activeWorkspaceId === executionWorkspaceId &&
          teamWorkspaceStore.workspaceTransitionGeneration ===
            executionWorkspaceGeneration,
      )
      while (this.queueItems.length) {
        const {
          number,
          batchCount,
          queueNodeIds,
          requestId,
          workflowQueueIntent,
          submission,
          imageRun,
          executionSnapshot,
          ...queueingScope
        } = this.queueItems.pop()!
        activeSubmission = submission
        activeImageRun = imageRun
        const { queueingGraph, queueingGraphGeneration, queueingProjectId } =
          queueingScope
        const projectChanged = () => currentProjectId() !== queueingProjectId
        let queuedCount = 0
        let acceptedCount = 0
        const workflowExecutionIntent: WorkflowExecutionIntent = {
          trigger_source: normalizeExecutionTriggerSource(
            workflowQueueIntent?.trigger_source,
          ),
        }
        const previewMethod = useSettingStore().get(
          'Comfy.Execution.PreviewMethod',
        )

        const isPartialExecution = !!queueNodeIds?.length
        let stoppedOnWorkflowChange = false
        for (let i = 0; i < batchCount; i++) {
          if (projectChanged()) break
          if (hasQueueingScopeChanged(this.app.rootGraph, queueingScope)) {
            stoppedOnWorkflowChange = true
            break
          }
          const queuedWorkflow = useWorkspaceStore().workflow
            .activeWorkflow as ComfyWorkflow
          const queuedCloudWorkflow = projectWorkflowRunIds(queuedWorkflow)
          let executionContext: ExecutionContext | undefined
          let submissionAccepted = false
          if (telemetry) {
            try {
              executionContext = getExecutionContext({
                workflow: useWorkspaceStore().workflow.activeWorkflow,
                graph: queueingGraph,
              })
            } catch (error) {
              console.error(
                '[Telemetry] Workflow context collection failed',
                error,
              )
            }
          }

          const queuedNodes = mapUniqueNodes(queueingGraph, (node) => node)

          for (const node of queuedNodes) {
            for (const widget of node.widgets ?? []) {
              widget.beforeQueued?.({ isPartialExecution })
            }
            applyPromotedWidgetControl(node, 'beforeQueued')
          }

          const queuedRootGraphId = toRootGraphId(queueingGraph.id)
          const queueingGraphKeepsId = () =>
            queueingGraph.id === queuedRootGraphId
          const queuedMode = getWorkflowMode(queuedWorkflow)
          const startTime = performance.now()
          const p = await this.app
            .graphToPrompt(queueingGraph)
            .catch((error: unknown) => {
              telemetry?.trackExecutionOutcome({
                startTime,
                endTime: performance.now(),
                success: false,
                failureReason: 'prompt_build_failed',
                ...workflowExecutionIntent,
              })
              reportError(error, {
                surface: 'graph',
                errorType: 'error_building_prompt',
                fingerprint: promptBuildErrorFingerprint(error),
                logToConsole: false,
              })
              throw error
            })
          if (
            hasQueueingGraphReloadedInPlace(
              queueingGraph,
              queueingGraphGeneration,
            )
          ) {
            stoppedOnWorkflowChange = true
            break
          }
          let workflowContext: WorkflowExecutionContext | undefined
          if (executionContext) {
            workflowContext = toWorkflowExecutionContext(executionContext, {
              executableNodeCount: Object.keys(p.output).length,
              executionScope: isPartialExecution ? 'partial' : 'full',
              viewMode: queuedMode,
            })
          }
          if (
            workspaceChangedWhileAuthenticating ||
            executionWorkspaceId !== teamWorkspaceStore.activeWorkspaceId ||
            executionWorkspaceGeneration !==
              teamWorkspaceStore.workspaceTransitionGeneration
          ) {
            useDialogService().showErrorDialog(
              new Error(t('errorDialog.workspaceChangedDuringExecution')),
              {
                title: t('errorDialog.promptExecutionError'),
                reportType: 'promptExecutionError',
              },
            )
            queueResultOverride = false
            break
          }
          const ordinaryRun = submission
            ? undefined
            : ordinaryRunWithoutChat(p.output, queueNodeIds)
          const output = submission
            ? submission.prepare(p.output)
            : (ordinaryRun?.output ?? p.output)
          if (!output) break
          const targets = ordinaryRun?.targets
          if (
            ordinaryRun &&
            hasQueueingScopeChanged(this.app.rootGraph, queueingScope)
          ) {
            stoppedOnWorkflowChange = true
            break
          }
          if (
            !submission &&
            refusedAfterChatPruning(
              ordinaryRun,
              output,
              workflowQueueIntent,
              queueNodeIds,
            )
          ) {
            queueResultOverride = false
            break
          }
          if (submission && !api.clientId) break
          if (projectChanged()) break
          const runSentAt = Date.now()
          const runProjectId = currentProjectId()
          executionStore.beginQueueSubmission()
          try {
            api.authToken = comfyOrgAuthToken
            api.apiKey = comfyOrgApiKey ?? undefined
            api.loadedReleaseId = loadedReleaseId()
            executionErrorStore.recordNodeErrors(queuedRootGraphId, null)
            imageRun?.beginSubmission(
              queueingGraph._nodes
                .filter(isActiveSaveImage)
                .map((node) => String(node.id))
                .filter((id) => output[id]?.class_type === 'SaveImage'),
            )
            const res = await api.queuePrompt(
              number,
              { ...p, output },
              {
                partialExecutionTargets: ordinaryRun ? targets : queueNodeIds,
                previewMethod,
                promptId: submission?.promptId,
                cloudWorkflow: queuedCloudWorkflow,
                workflowPath: isCloud
                  ? lineageWorkflowPath(queuedWorkflow)
                  : undefined,
              },
            )
            const responseReceivedAt = performance.now()
            delete api.authToken
            delete api.apiKey
            delete api.loadedReleaseId
            submissionAccepted = Boolean(res.prompt_id)
            imageRun?.accept(res.prompt_id, res.node_errors)
            activeSubmission?.settle(
              res.prompt_id === submission?.promptId ? 'accepted' : 'unknown',
            )
            activeSubmission = undefined
            if (!res.prompt_id) {
              telemetry?.trackExecutionOutcome({
                startTime,
                endTime: responseReceivedAt,
                success: false,
                failureReason: 'submission_failed',
                ...workflowExecutionIntent,
                ...(workflowContext && { workflowContext }),
              })
            }
            if (queueingGraphKeepsId())
              executionErrorStore.recordSubmissionNodeErrors(
                queuedRootGraphId,
                res.node_errors,
                res.prompt_id,
              )
            queueResultOverride = null
            try {
              if (res.prompt_id) {
                executionStore.storeJob({
                  id: res.prompt_id,
                  nodes: Object.keys(output),
                  promptOutput: output,
                  startTime,
                  submissionAcceptedAt: responseReceivedAt,
                  workflow: queuedWorkflow,
                  mode: queuedMode,
                  workflowContext,
                  workflowExecutionIntent,
                  executionSnapshot,
                })
              } else if (submission?.promptId) {
                executionStore.settlePendingExecutionTelemetry(
                  submission.promptId,
                )
              }
            } catch (error) {
              if (res.prompt_id) {
                executionStore.settlePendingExecutionTelemetry(res.prompt_id)
              }
              console.warn('Failed to store queued job metadata', {
                promptId: res.prompt_id,
                error,
              })
            }
            if (
              queueingGraphKeepsId() &&
              executionErrorStore.nodeErrorsFor(queuedRootGraphId)
            ) {
              executionErrorStore.showErrorOverlayIfViewed(queuedRootGraphId)
              this.app.canvas.draw(true, true)
            }
          } catch (error: unknown) {
            if (submission?.promptId) {
              executionStore.settlePendingExecutionTelemetry(
                submission.promptId,
              )
            }
            imageRun?.rejectSubmission()
            const outageRetryAfterSeconds = servedBudgetCheckOutage(error)
            const outcome =
              outageRetryAfterSeconds !== undefined ||
              (error instanceof PromptExecutionError &&
                error.status !== undefined &&
                error.status < 500)
                ? 'rejected'
                : 'unknown'
            activeSubmission?.settle(outcome)
            activeSubmission = undefined
            if (
              isProjectChangedAbort(error) ||
              (isAbortError(error) && projectChanged())
            ) {
              queueResultOverride = false
              break
            }
            telemetry?.trackExecutionOutcome({
              startTime,
              endTime: performance.now(),
              success: false,
              failureReason:
                error instanceof PromptExecutionError
                  ? 'submission_rejected'
                  : 'submission_failed',
              ...workflowExecutionIntent,
              ...(workflowContext && { workflowContext }),
            })
            if (error instanceof PromptExecutionError) {
              queueResultOverride = !error.response.node_errors
            }
            if (
              handledDefaultProjectRunNotPermitted(error) ||
              handledReleaseChange(error) ||
              handledNotRunningDeployment(error, runSentAt) ||
              handledDeploymentNotPermitted(error, runProjectId)
            ) {
              queueResultOverride = false
              break
            }
            if (submission && outcome === 'unknown') {
              queueResultOverride = false
              break
            }
            if (outageRetryAfterSeconds !== undefined) {
              const remainingBatchCount = batchCount - i
              if (!submission)
                showBudgetCheckUnavailableDialog({
                  retryAfterSeconds: outageRetryAfterSeconds,
                  onTryAgain: () => {
                    if (
                      hasQueueingScopeChanged(
                        this.app.rootGraph,
                        queueingScope,
                      ) ||
                      teamWorkspaceStore.workspaceTransitionGeneration !==
                        executionWorkspaceGeneration
                    )
                      return 'workflow_changed'
                    this.app
                      .queuePrompt(number, remainingBatchCount, {
                        queueNodeIds,
                        intent: workflowQueueIntent,
                      })
                      .catch(useErrorHandling().toastErrorHandler)
                    return 'resubmitted'
                  },
                })
              reportError(error, {
                surface: 'billing',
                errorType: 'error_checking_workspace_budget',
              })
              break
            }
            const ownerRefusal = servedOwnerBudgetRefusal(error)
            if (ownerRefusal) {
              showOwnerBudgetRefusalDialog(ownerRefusal)
              console.error(error)
              break
            }
            trackMemberBudgetRefusalViewed(servedBudgetRefusal(error)?.response)
            const hasPromptNodeErrors =
              error instanceof PromptExecutionError &&
              Object.keys(error.response.node_errors ?? {}).length > 0
            const promptError =
              error instanceof PromptExecutionError
                ? (normalizePromptError(error.response.error) ??
                  unshapedPromptFailure(error))
                : null
            if (promptError?.type === 'FREE_TIER_EXHAUSTED') refreshBalance()
            const promptPrecondition = promptError
              ? (resolveAccountPrecondition({
                  exceptionType: promptError.type,
                  exceptionMessage: promptError.message,
                }) ?? promptRefusalPrecondition(servedRefusal(error)))
              : undefined
            if (promptPrecondition) {
              const opened = await useAccountPreconditionDialog().open(
                promptPrecondition,
                {
                  runRefused: true,
                  creditsLocked: promptErrorHasLockedCredits(
                    error instanceof PromptExecutionError
                      ? error.response.error
                      : null,
                  ),
                  ...(promptError?.type &&
                    promptError.type !== 'error' && {
                      refusalType: promptError.type,
                    }),
                  ...(error instanceof PromptExecutionError &&
                    promptErrorNeedsGoogleSignIn(error.response.error) && {
                      googleSignInRequired: true,
                    }),
                },
              )
              if (opened) {
                console.error(error)
                break
              }
            }
            if (
              error instanceof PromptExecutionError &&
              promptError?.type === 'missing_node_type'
            ) {
              if (queueingGraphKeepsId())
                rescanAndSurfaceMissingNodes(queueingGraph)
            } else if (
              error instanceof PromptExecutionError &&
              error.status === 403 &&
              !hasPromptNodeErrors
            ) {
              const raw: Record<string, unknown> = error.response
              const rawError =
                raw.error && typeof raw.error === 'object'
                  ? (raw.error as Record<string, unknown>)
                  : undefined
              const detail =
                typeof raw.message === 'string'
                  ? raw.message
                  : typeof rawError?.message === 'string'
                    ? rawError.message
                    : typeof raw.error === 'string'
                      ? raw.error
                      : t('errorDialog.accessRestrictedMessage')
              useDialogService().showErrorDialog(new Error(detail), {
                title: t('errorDialog.accessRestrictedTitle'),
                reportType: 'accessRestrictedError',
              })
            } else if (
              !useSettingStore().get('Comfy.RightSidePanel.ShowErrorsTab') ||
              !(error instanceof PromptExecutionError)
            ) {
              useDialogService().showErrorDialog(error, {
                title: t('errorDialog.promptExecutionError'),
                reportType: 'promptExecutionError',
              })
            }
            console.error(error)

            if (
              error instanceof PromptExecutionError &&
              queueingGraphKeepsId()
            ) {
              const nodeErrors = error.response.node_errors
              executionErrorStore.recordNodeErrors(
                queuedRootGraphId,
                nodeErrors ?? null,
              )

              if (
                (!nodeErrors || Object.keys(nodeErrors).length === 0) &&
                promptError
              ) {
                const refusal = {
                  ...withCloudRefusalReason(promptError, error),
                  ...(acceptedCount > 0 && {
                    batch_queued: acceptedCount,
                    batch_requested: batchCount,
                  }),
                }
                executionErrorStore.recordSubmissionRefusal(
                  queuedRootGraphId,
                  refusal,
                )
              }

              executionErrorStore.showErrorOverlayIfViewed(queuedRootGraphId)
              this.app.canvas.draw(true, true)
            }
            break
          } finally {
            executionStore.endQueueSubmission()
          }

          queuedCount++
          if (submissionAccepted) {
            acceptedCount++
            refreshBalance()
          }

          executeWidgetsCallback(queuedNodes, 'afterQueued', {
            isPartialExecution,
          })
          for (const node of queuedNodes) {
            applyPromotedWidgetControl(node, 'afterQueued')
          }
        }

        activeSubmission?.settle('rejected')
        imageRun?.rejectSubmission()
        activeSubmission = undefined
        activeImageRun = undefined
        if (stoppedOnWorkflowChange) {
          useToast().warning(
            t('toastMessages.batchStoppedOnWorkflowChange', {
              queued: acceptedCount,
              requested: batchCount,
            }),
          )
        }

        if (queuedCount > 0) {
          this.app.canvas.draw(true, true)
          void this.app.ui.queue.update().catch((error) => {
            reportError(error, {
              surface: 'graph',
              errorType: 'queue_ui_update_failure',
            })
          })
          api.dispatchCustomEvent('promptQueued', {
            number,
            batchCount: queuedCount,
            requestId,
          })
        }
      }
    } finally {
      activeSubmission?.settle('rejected')
      activeImageRun?.rejectSubmission()
      this.queueItems = this.queueItems.filter((item) => {
        if (!item.submission) return true
        item.submission.settle('rejected')
        return false
      })
      this.processingQueue = false
    }
    return (
      queueResultOverride ??
      !executionErrorStore.nodeErrorsFor(queueingRootGraphId)
    )
  }
}
