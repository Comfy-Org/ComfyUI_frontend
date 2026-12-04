import { until } from '@vueuse/core'

import { useAppMode } from '@/composables/useAppMode'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type {
  WorkflowOpening,
  MissingNodeType
} from '@/platform/workflowErrors/nodeReplacement/types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { DEPLOYMENT_LISTING_MISSING_NODES_WAIT_MS } from '@/platform/workspace/api/deploymentListingTimeouts'
import { useWorkflowNeedsDeployment } from '@/platform/workspace/composables/useCustomDeploymentOffered'
import { UNKNOWN_RECHECK_DELAYS_MS } from '@/platform/workspace/composables/useDeploymentCompatibility'
import { useDeploymentSwitcherOffered } from '@/platform/workspace/composables/useDeploymentSwitcherOffered'
import { waitForDeploymentListing } from '@/platform/workspace/composables/waitForDeploymentPick'
import { nodesNeedingDeployment } from '@/platform/workspace/missingForDeployment'
import {
  openWorkflowNeedsDeploymentDialog,
  preloadWorkflowNeedsDeploymentDialog
} from '@/platform/workspace/openCustomDeploymentDialog'
import { openWorkflowForCheck } from '@/platform/workspace/openWorkflowForCheck'
import { useCustomDeploymentOfferStore } from '@/platform/workspace/stores/customDeploymentOfferStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import {
  answersForWorkflow,
  workflowDeploymentOffer
} from '@/platform/workspace/workflowDeploymentOffer'
import type {
  CheckedWorkflow,
  MarkFor
} from '@/platform/workspace/workflowDeploymentOffer'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'

const RECHECK_ROUND_TRIPS_MS = 3000

/** How long the dialog waits for the compatibility check to settle what to offer before it stays closed: the first re-check's delay plus time for both requests. */
export const COMPATIBILITY_WAIT_MS =
  UNKNOWN_RECHECK_DELAYS_MS[0] + RECHECK_ROUND_TRIPS_MS

function offerSettled(markFor: MarkFor, workflow: CheckedWorkflow): boolean {
  return (
    answersForWorkflow(markFor, workflow) &&
    (markFor(null)?.kind !== 'missing' || knowsWhatToOffer(markFor, workflow))
  )
}

async function compatibilityAnswered(
  markFor: MarkFor,
  workflow: CheckedWorkflow
): Promise<void> {
  const asks =
    useFeatureFlags().flags.deploymentCompatibilityMarksEnabled &&
    useDeploymentPickStore().deployments.length > 0
  if (!asks) return
  await until(() => offerSettled(markFor, workflow)).toBe(true, {
    timeout: COMPATIBILITY_WAIT_MS
  })
}

function offersSwitch(markFor: MarkFor, workflow: CheckedWorkflow): boolean {
  const deployments = useDeploymentPickStore().deployments
  return (
    deployments.length > 0 &&
    workflowDeploymentOffer(deployments, markFor, workflow).kind === 'switch'
  )
}

function knowsWhatToOffer(
  markFor: MarkFor,
  workflow: CheckedWorkflow
): boolean {
  const deployments = useDeploymentPickStore().deployments
  return (
    deployments.length === 0 ||
    workflowDeploymentOffer(deployments, markFor, workflow).kind !== 'unchecked'
  )
}

async function offerCustomDeployment(
  missingNodes: readonly MissingNodeType[],
  markFor: MarkFor,
  opening: WorkflowOpening
): Promise<void> {
  const workflowStore = useWorkflowStore()
  const noticedWorkflow = workflowStore.activeWorkflow
  const checkedWorkflow = openWorkflowForCheck(missingNodes)
  const cardLoaded = preloadWorkflowNeedsDeploymentDialog()
  const needsDeployment = useWorkflowNeedsDeployment()
  await waitForDeploymentListing(DEPLOYMENT_LISTING_MISSING_NODES_WAIT_MS)
  await compatibilityAnswered(markFor, checkedWorkflow)
  if (!(await cardLoaded)) return
  const stillNoticed =
    workflowStore.activeWorkflow === noticedWorkflow &&
    useExecutionErrorStore().isErrorOverlayOpen &&
    !useAppMode().isAppMode.value
  if (
    !stillNoticed ||
    !needsDeployment.value ||
    !knowsWhatToOffer(markFor, checkedWorkflow)
  ) {
    return
  }
  if (opening === 'reopened' && !offersSwitch(markFor, checkedWorkflow)) return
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
  nodeTypes: readonly MissingNodeType[],
  markFor: MarkFor,
  opening: WorkflowOpening = 'brought_in'
): Promise<void> {
  useExecutionErrorStore().showErrorOverlay()
  const missingNodes = nodesNeedingDeployment(nodeTypes)
  if (!useDeploymentSwitcherOffered().value || missingNodes.length === 0) return
  await offerCustomDeployment(missingNodes, markFor, opening).catch(
    (error: unknown) => {
      reportError(error, {
        errorType: 'error_offering_custom_deployment',
        surface: 'platform'
      })
    }
  )
}
