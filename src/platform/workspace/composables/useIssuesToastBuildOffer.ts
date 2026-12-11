import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { CustomDeploymentOfferBasis } from '@comfyorg/telemetry/types'
import { computed } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import { useWorkflowNeedsDeployment } from '@/platform/workspace/composables/useCustomDeploymentOffered'
import { useDeploymentCompatibility } from '@/platform/workspace/composables/useDeploymentCompatibility'
import { fullDeploymentLabel } from '@/platform/workspace/composables/useDeploymentLabels'
import { nodesNeedingDeployment } from '@/platform/workspace/missingForDeployment'
import { openWorkflowNeedsDeploymentDialog } from '@/platform/workspace/openCustomDeploymentDialog'
import { openWorkflowForCheck } from '@/platform/workspace/openWorkflowForCheck'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { NEW_DEPLOYMENT_FOR_WORKFLOW } from '@/platform/workspace/platformFrame/platformFrameWaysIn'
import { useCustomDeploymentOfferStore } from '@/platform/workspace/stores/customDeploymentOfferStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { workflowDeploymentOffer } from '@/platform/workspace/workflowDeploymentOffer'

export type IssuesToastBuildOffer =
  | { kind: 'switch'; buildName: string }
  | { kind: 'create'; basis: CustomDeploymentOfferBasis }
  | { kind: 'checking' }

/** The Custom Build the issues toast offers for the open workflow's missing nodes, checking while the compatibility check has not settled what to offer, or null; open starts a Custom Build in the Platform frame when it offers Create and the frame is available, else shows the workflow deployment dialog. */
export function useIssuesToastBuildOffer() {
  const needsDeployment = useWorkflowNeedsDeployment()
  const pickStore = useDeploymentPickStore()
  const missingNodesErrorStore = useMissingNodesErrorStore()
  const workflowStore = useWorkflowStore()
  const { markFor, isChecking, failedCheckNodeTypes, retryPending } =
    useDeploymentCompatibility()

  function offerFromCheck(
    deployments: readonly WorkspaceDeployment[]
  ): IssuesToastBuildOffer | null {
    const rootGraphId = workflowStore.activeWorkflow?.graph?.id
    const missingNodeTypes =
      rootGraphId === undefined
        ? []
        : (missingNodesErrorStore.missingNodesErrorFor(
            toRootGraphId(rootGraphId)
          )?.nodeTypes ?? [])
    const workflowOffer = workflowDeploymentOffer(
      deployments,
      markFor,
      openWorkflowForCheck(nodesNeedingDeployment(missingNodeTypes)),
      { failedCheckNodeTypes: failedCheckNodeTypes.value }
    )
    if (workflowOffer.kind === 'switch') {
      return {
        kind: 'switch',
        buildName: fullDeploymentLabel(workflowOffer.choices[0].deployment)
      }
    }
    if (workflowOffer.kind !== 'noneRunIt') return null
    return {
      kind: 'create',
      basis: workflowOffer.basis
    }
  }

  const offer = computed<IssuesToastBuildOffer | null>(() => {
    if (!needsDeployment.value) return null
    const deployments = pickStore.deployments
    if (deployments.length === 0) return { kind: 'create', basis: 'no_builds' }
    const fromCheck = offerFromCheck(deployments)
    if (fromCheck) return fromCheck
    return isChecking.value && !answeredWithoutOffer(deployments)
      ? { kind: 'checking' }
      : null
  })

  function answeredWithoutOffer(
    deployments: readonly { deployment_id: string }[]
  ): boolean {
    return (
      markFor(null)?.kind === 'runs' ||
      deployments.some(
        ({ deployment_id }) => markFor(deployment_id)?.kind === 'runs'
      )
    )
  }

  function createsSettled(): boolean {
    const current = offer.value
    return (
      current?.kind === 'create' &&
      !(current.basis === 'editor_missing_list' && retryPending.value)
    )
  }

  function open() {
    if (
      createsSettled() &&
      usePlatformFrameStore().open(NEW_DEPLOYMENT_FOR_WORKFLOW, 'issues_toast')
    ) {
      useCustomDeploymentOfferStore().offerOnce()
      return
    }
    void openWorkflowNeedsDeploymentDialog('issues_toast')
  }

  return { offer, open }
}
