import type { CompatibilityModel } from '@comfyorg/ingest-types'

import type {
  CloudWorkflowCheckState,
  CloudWorkflowGaps,
  UncheckedModelInput,
} from '@/platform/openOnCloud/cloudWorkflowCheck'

export type RunOnCloudModalState =
  | { kind: 'checking' }
  | {
      kind: 'ready'
      asksToSignIn: boolean
      workspaceId?: string
      uncheckedInputs: UncheckedModelInput[]
    }
  | { kind: 'deploySetup' }
  | { kind: 'missingModels'; models: CompatibilityModel[] }

function needsDeployment({ nodePacks, models }: CloudWorkflowGaps): boolean {
  return (
    nodePacks.length > 0 || models.some((model) => model.requires_deployment)
  )
}

export function runOnCloudModalState(
  check: CloudWorkflowCheckState,
  { signedIn }: { signedIn: boolean },
): RunOnCloudModalState {
  if (check.phase !== 'answered') return { kind: 'checking' }
  const { verdict } = check
  switch (verdict.kind) {
    case 'canOpen':
      return {
        kind: 'ready',
        asksToSignIn: !signedIn,
        workspaceId: verdict.workspaceId,
        uncheckedInputs: verdict.uncheckedInputs ?? [],
      }
    case 'missing':
      return needsDeployment(verdict.gaps)
        ? { kind: 'deploySetup' }
        : {
            kind: 'missingModels',
            models: verdict.gaps.models,
          }
  }
}
