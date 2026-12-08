import { createEventHook } from '@vueuse/core'
import { defineStore } from 'pinia'
import { shallowRef, watch } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { reportError } from '@comfyorg/telemetry/reportError'
import {
  budgetCapRefusalMessage,
  ownerBudgetRefusal,
  servedRunRefusal
} from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import type {
  DeploymentBudgetLine,
  DeploymentStartRefusal,
  DeploymentStartRefused,
  DeploymentStartEvent,
  DeploymentStarts
} from '@/platform/workspace/deploymentStartState'
import { reduceDeploymentStarts } from '@/platform/workspace/deploymentStartState'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const REFUSALS_BY_CODE = new Map<string, DeploymentStartRefusal>([
  ['PAYMENT_REQUIRED', 'noCredits'],
  ['CONCURRENCY_LIMIT', 'tooManyRunning']
])

const UNAVAILABLE_STATUSES = new Set([403, 404, 405, 501])

function reasonFor(err: WorkspaceApiError): DeploymentStartRefusal {
  const byCode =
    err.code === undefined ? undefined : REFUSALS_BY_CODE.get(err.code)
  if (byCode) return byCode
  if (err.status !== undefined && UNAVAILABLE_STATUSES.has(err.status)) {
    return 'unavailable'
  }
  return 'failed'
}

function budgetLineOf(
  response: unknown,
  { readsBudgetCaps }: { readsBudgetCaps: boolean }
): DeploymentBudgetLine | undefined {
  const owner = readsBudgetCaps ? ownerBudgetRefusal(response) : undefined
  if (!owner) {
    return budgetCapRefusalMessage(
      servedRunRefusal(response, { readsBudgetCaps })
    )
  }
  return {
    key: `subscription.plansLink.budgetRefused.owner.${owner.cap}`,
    resetsAt: owner.resetsAt,
    amounts: {
      spentCredits: owner.spentCredits,
      limitCredits: owner.limitCredits
    }
  }
}

function refusalOf(
  err: unknown,
  { readsBudgetCaps }: { readsBudgetCaps: boolean }
): DeploymentStartRefused {
  if (!(err instanceof WorkspaceApiError)) {
    return { reason: 'failed', message: null }
  }
  const message = err.code === undefined ? null : err.message || null
  const budgetLine = budgetLineOf(err.response, { readsBudgetCaps })
  return budgetLine
    ? { reason: 'budget', message, budgetLine }
    : { reason: reasonFor(err), message }
}

function isUnanswered(err: unknown): boolean {
  return (
    !(err instanceof WorkspaceApiError) ||
    err.status === undefined ||
    err.status >= 500
  )
}

/**
 * The Starts this page asked for: each lasts until the listing after it lands,
 * and a refusal lasts while the listing says the deployment can still start.
 */
export const useDeploymentStartStore = defineStore('deploymentStart', () => {
  const pickStore = useDeploymentPickStore()
  const workspaceStore = useTeamWorkspaceStore()
  const { flags } = useFeatureFlags()

  const starts = shallowRef<DeploymentStarts>(new Map())
  const budgetRefused = createEventHook<unknown>()

  function dispatch(event: DeploymentStartEvent) {
    starts.value = reduceDeploymentStarts(starts.value, event)
  }

  watch(
    () => pickStore.deployments,
    (deployments) => dispatch({ type: 'listed', deployments })
  )

  const startAskedAt = new Map<string, number>()

  function lastStartAskedAt(deploymentId: string): number | null {
    return startAskedAt.get(deploymentId) ?? null
  }

  function forgetStartAsk(deploymentId: string, askedBefore?: number) {
    if (askedBefore === undefined) startAskedAt.delete(deploymentId)
    else startAskedAt.set(deploymentId, askedBefore)
  }

  function publishRefusal(deploymentId: string, err: unknown) {
    const refused = refusalOf(err, {
      readsBudgetCaps: flags.workspaceBudgetsHardCapsEnabled
    })
    dispatch({ type: 'refused', deploymentId, ...refused })
    if (
      refused.reason === 'budget' &&
      flags.billingNewUxEnabled &&
      err instanceof WorkspaceApiError
    ) {
      void budgetRefused.trigger(err.response)
    }
  }

  async function start(deploymentId: string): Promise<void> {
    const workspaceId = workspaceStore.workspaceId
    if (!workspaceId) return
    if (starts.value.get(deploymentId)?.phase === 'requested') return
    const askedAs = workspaceStore.identityGeneration
    const askedBefore = startAskedAt.get(deploymentId)
    startAskedAt.set(deploymentId, Date.now())
    dispatch({ type: 'requested', deploymentId })
    const outlivedItsWorkspace = () =>
      workspaceStore.identityGeneration !== askedAs ||
      workspaceStore.workspaceId !== workspaceId
    let answered: string
    try {
      answered = (await workspaceApi.startDeployment(workspaceId, deploymentId))
        .status
    } catch (err) {
      if (isUnanswered(err)) {
        reportError(err, {
          surface: 'workspace',
          errorType: 'error_starting_deployment'
        })
      } else {
        forgetStartAsk(deploymentId, askedBefore)
      }
      if (outlivedItsWorkspace()) dispatch({ type: 'abandoned', deploymentId })
      else publishRefusal(deploymentId, err)
      return
    }
    if (outlivedItsWorkspace()) {
      dispatch({ type: 'abandoned', deploymentId })
      return
    }
    pickStore.followStart(deploymentId)
    pickStore.holdStarted(deploymentId, answered)
    await pickStore.load()
    dispatch({ type: 'taken', deploymentId })
  }

  return {
    starts,
    start,
    lastStartAskedAt,
    onBudgetRefused: budgetRefused.on
  }
})
