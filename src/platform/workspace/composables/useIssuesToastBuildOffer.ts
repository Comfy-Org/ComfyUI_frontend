import type { CustomDeploymentOfferBasis } from '@comfyorg/telemetry/types'
import { computed } from 'vue'

import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import { useWorkflowNeedsDeployment } from '@/platform/workspace/composables/useCustomDeploymentOffered'
import { useDeploymentCompatibility } from '@/platform/workspace/composables/useDeploymentCompatibility'
import { fullDeploymentLabel } from '@/platform/workspace/composables/useDeploymentLabels'
import { nodesNeedingDeployment } from '@/platform/workspace/missingForDeployment'
import { openWorkflowNeedsDeploymentDialog } from '@/platform/workspace/openCustomDeploymentDialog'
import { openWorkflowForCheck } from '@/platform/workspace/openWorkflowForCheck'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import {
  offersFromEditorList,
  workflowDeploymentOffer
} from '@/platform/workspace/workflowDeploymentOffer'

export type IssuesToastBuildOffer =
  | { kind: 'switch'; buildName: string }
  | { kind: 'create'; basis: CustomDeploymentOfferBasis }
  | { kind: 'checking' }

/** The Custom Build the issues toast offers for the open workflow's missing nodes, checking while the compatibility check has not settled what to offer, or null; open shows the workflow deployment dialog. */
export function useIssuesToastBuildOffer() {
  const needsDeployment = useWorkflowNeedsDeployment()
  const pickStore = useDeploymentPickStore()
  const missingNodesErrorStore = useMissingNodesErrorStore()
  const { markFor, isChecking, failedCheckNodeTypes } =
    useDeploymentCompatibility()

  function offerFromCheck(
    deployments: readonly WorkspaceDeployment[]
  ): IssuesToastBuildOffer | null {
    const workflow = openWorkflowForCheck(
      nodesNeedingDeployment(
        missingNodesErrorStore.missingNodesError?.nodeTypes ?? []
      )
    )
    const outcome = { failedCheckNodeTypes: failedCheckNodeTypes.value }
    const workflowOffer = workflowDeploymentOffer(
      deployments,
      markFor,
      workflow,
      outcome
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
      basis: offersFromEditorList(markFor, workflow, outcome)
        ? 'editor_missing_list'
        : 'check'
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

  function open() {
    void openWorkflowNeedsDeploymentDialog('issues_toast')
  }

  return { offer, open }
}
