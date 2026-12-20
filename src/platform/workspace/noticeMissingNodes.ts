import { until } from '@vueuse/core'

import { useAppMode } from '@/composables/useAppMode'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type {
  WorkflowOpening,
  MissingNodeType,
} from '@/platform/workflowErrors/nodeReplacement/types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { DEPLOYMENT_LISTING_MISSING_NODES_WAIT_MS } from '@/platform/workspace/api/deploymentListingTimeouts'
import { useWorkflowNeedsDeployment } from '@/platform/workspace/composables/useCustomDeploymentOffered'
import { useDeploymentSwitcherOffered } from '@/platform/workspace/composables/useDeploymentSwitcherOffered'
import { waitForDeploymentListing } from '@/platform/workspace/composables/waitForDeploymentPick'
import { nodesNeedingDeployment } from '@/platform/workspace/missingForDeployment'
import {
  openWorkflowNeedsDeploymentDialog,
  preloadWorkflowNeedsDeploymentDialog,
} from '@/platform/workspace/openCustomDeploymentDialog'
import { openWorkflowForCheck } from '@/platform/workspace/openWorkflowForCheck'
import { useCustomDeploymentOfferStore } from '@/platform/workspace/stores/customDeploymentOfferStore'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import {
  answersForWorkflow,
  offersFromEditorList,
  workflowDeploymentOffer,
} from '@/platform/workspace/workflowDeploymentOffer'
import type {
  CheckedWorkflow,
  CheckOutcome,
  CompatibilityCheck,
} from '@/platform/workspace/workflowDeploymentOffer'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'

/** How long the dialog waits for the compatibility check to settle what to offer before it stays closed. */
export const COMPATIBILITY_WAIT_MS = 8000

function checkOutcome(check: CompatibilityCheck): CheckOutcome {
  return { failedCheckNodeTypes: check.failedCheckNodeTypes() }
}

function offerSettled(
  check: CompatibilityCheck,
  workflow: CheckedWorkflow,
): boolean {
  if (
    !check.retryPending() &&
    offersFromEditorList(check.markFor, workflow, checkOutcome(check))
  ) {
    return true
  }
  return (
    answersForWorkflow(check.markFor, workflow) &&
    (check.markFor(null)?.kind !== 'missing' ||
      knowsWhatToOffer(check, workflow))
  )
}

async function compatibilityAnswered(
  check: CompatibilityCheck,
  workflow: CheckedWorkflow,
): Promise<void> {
  const asks =
    useFeatureFlags().flags.deploymentCompatibilityMarksEnabled &&
    useDeploymentPickStore().deployments.length > 0
  if (!asks) return
  await until(() => offerSettled(check, workflow)).toBe(true, {
    timeout: COMPATIBILITY_WAIT_MS,
  })
}

function offerFor(check: CompatibilityCheck, workflow: CheckedWorkflow) {
  return workflowDeploymentOffer(
    useDeploymentPickStore().deployments,
    check.markFor,
    workflow,
    checkOutcome(check),
  )
}

function offersSwitch(
  check: CompatibilityCheck,
  workflow: CheckedWorkflow,
): boolean {
  return (
    useDeploymentPickStore().deployments.length > 0 &&
    offerFor(check, workflow).kind === 'switch'
  )
}

function knowsWhatToOffer(
  check: CompatibilityCheck,
  workflow: CheckedWorkflow,
): boolean {
  return (
    useDeploymentPickStore().deployments.length === 0 ||
    offerFor(check, workflow).kind !== 'unchecked'
  )
}

async function offerCustomDeployment(
  rootGraphId: RootGraphId,
  missingNodes: readonly MissingNodeType[],
  check: CompatibilityCheck,
  opening: WorkflowOpening,
): Promise<void> {
  const workflowStore = useWorkflowStore()
  const noticedWorkflow = workflowStore.activeWorkflow
  const checkedWorkflow = openWorkflowForCheck(missingNodes)
  const cardLoaded = preloadWorkflowNeedsDeploymentDialog()
  const needsDeployment = useWorkflowNeedsDeployment()
  await waitForDeploymentListing(DEPLOYMENT_LISTING_MISSING_NODES_WAIT_MS)
  await compatibilityAnswered(check, checkedWorkflow)
  if (!(await cardLoaded)) return
  const stillNoticed =
    workflowStore.activeWorkflow === noticedWorkflow &&
    useExecutionErrorStore().isErrorOverlayOpenFor(rootGraphId) &&
    !useAppMode().isAppMode.value &&
    !usePlatformFrameStore().isShown
  if (
    !stillNoticed ||
    !needsDeployment.value ||
    !knowsWhatToOffer(check, checkedWorkflow)
  ) {
    return
  }
  if (opening === 'reopened' && !offersSwitch(check, checkedWorkflow)) return
  const offerStore = useCustomDeploymentOfferStore()
  if (!offerStore.offerOnce()) return
  let opened = false
  try {
    opened = await openWorkflowNeedsDeploymentDialog()
  } finally {
    if (!opened) offerStore.withdrawOffer()
  }
}

/** Shows the error overlay for missing nodes and, once per page, the Custom Build dialog when it has an offer. */
export async function noticeMissingNodes(
  rootGraphId: RootGraphId,
  nodeTypes: readonly MissingNodeType[],
  check: CompatibilityCheck,
  opening: WorkflowOpening = 'brought_in',
): Promise<void> {
  useErrorOverlayStore().showErrorOverlay(rootGraphId)
  const missingNodes = nodesNeedingDeployment(nodeTypes)
  if (!useDeploymentSwitcherOffered().value || missingNodes.length === 0) return
  await offerCustomDeployment(rootGraphId, missingNodes, check, opening).catch(
    (error: unknown) => {
      reportError(error, {
        errorType: 'error_offering_custom_deployment',
        surface: 'platform',
      })
    },
  )
}
