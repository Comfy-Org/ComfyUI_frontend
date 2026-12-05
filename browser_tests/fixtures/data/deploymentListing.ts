import type {
  DeploymentCompatibility,
  DeploymentCompatibilityRequest,
  WorkspaceDeployment,
  WorkspaceDeploymentList
} from '@comfyorg/ingest-types'

import { MISSING_PACK_NODE_TYPES } from '@e2e/fixtures/data/missingPackNodes'

const LEGACY_BROWSER_DEPLOYMENT: WorkspaceDeployment = {
  deployment_id: 'dep-legacy-browser',
  deployment_name: 'production',
  release_id: 'release-legacy-browser',
  build_id: 'build-legacy-browser',
  build_name: 'Legacy Browser Studio',
  release_version: 1,
  status: 'ready',
  can_start: false,
  created_at: '2026-10-01T00:00:00Z'
}

export const DEPLOYMENT_LISTING: WorkspaceDeploymentList = {
  builds_visible: true,
  picked_deployment_id: 'dep-legacy-browser',
  pick_source: 'browser',
  items: [LEGACY_BROWSER_DEPLOYMENT]
}

export const JUST_READY_DEPLOYMENT_ID = 'dep-just-ready'

export const JUST_READY_DEPLOYMENT_LISTING: WorkspaceDeploymentList = {
  ...DEPLOYMENT_LISTING,
  items: [
    {
      deployment_id: JUST_READY_DEPLOYMENT_ID,
      deployment_name: 'staging',
      release_id: 'release-just-ready',
      build_id: 'build-just-ready',
      build_name: 'Just Ready Studio',
      release_version: 1,
      status: 'ready',
      can_start: false,
      created_at: '2026-10-02T00:00:00Z'
    },
    LEGACY_BROWSER_DEPLOYMENT
  ]
}

const CLOUD_MISSING_A_NODE: DeploymentCompatibility['cloud'] = {
  missing_node_types: ['KSampler']
}

export const JUST_READY_UNKNOWN: DeploymentCompatibility = {
  cloud: CLOUD_MISSING_A_NODE,
  deployments: [
    {
      deployment_id: JUST_READY_DEPLOYMENT_ID,
      missing_node_types: [],
      unknown: true
    },
    {
      deployment_id: 'dep-legacy-browser',
      missing_node_types: [],
      unknown: false
    }
  ]
}

export const JUST_READY_COMPATIBLE: DeploymentCompatibility = {
  cloud: CLOUD_MISSING_A_NODE,
  deployments: [
    {
      deployment_id: JUST_READY_DEPLOYMENT_ID,
      missing_node_types: [],
      unknown: false
    },
    {
      deployment_id: 'dep-legacy-browser',
      missing_node_types: [],
      unknown: false
    }
  ]
}

export const QA_RELEASE_V1 = '5f0c1a10-0000-4000-8000-000000000001'
export const QA_RELEASE_V2 = '5f0c1a10-0000-4000-8000-000000000002'

export const QA_DEPLOYMENT: WorkspaceDeployment = {
  deployment_id: 'dep-5f0c1a10-0000-4000-8000-0000000000d1',
  deployment_name: 'qa-extensions-test',
  release_id: QA_RELEASE_V1,
  build_id: '5f0c1a10-0000-4000-8000-0000000000b1',
  build_name: 'qa-rgthree-test',
  release_version: 1,
  status: 'ready',
  can_start: false,
  created_at: '2026-11-26T09:00:00Z'
}

export const QA_DEPLOYMENT_ON_V2: WorkspaceDeployment = {
  ...QA_DEPLOYMENT,
  release_id: QA_RELEASE_V2,
  release_version: 2
}

export const QA_DEPLOYMENT_STOPPED: WorkspaceDeployment = {
  ...QA_DEPLOYMENT,
  status: 'stopped',
  can_start: true
}

export const NEW_DEPLOYMENT: WorkspaceDeployment = {
  deployment_id: 'dep-5f0c1a10-0000-4000-8000-0000000000d2',
  deployment_name: 'qa-new-deployment',
  release_id: '5f0c1a10-0000-4000-8000-000000000003',
  build_id: '5f0c1a10-0000-4000-8000-0000000000b2',
  build_name: 'qa-new-build',
  release_version: 1,
  status: 'ready',
  can_start: false,
  created_at: '2026-11-26T11:24:00Z'
}

export const PLAIN_DEPLOYMENT: WorkspaceDeployment = {
  deployment_id: 'dep-5f0c1a10-0000-4000-8000-0000000000d3',
  deployment_name: 'qa-plain-deployment',
  release_id: '5f0c1a10-0000-4000-8000-000000000004',
  build_id: '5f0c1a10-0000-4000-8000-0000000000b3',
  build_name: 'qa-plain-build',
  release_version: 1,
  status: 'ready',
  can_start: false,
  created_at: '2026-11-20T09:00:00Z'
}

const DEPLOYMENTS_WITH_THE_PACK = [
  QA_DEPLOYMENT.deployment_id,
  NEW_DEPLOYMENT.deployment_id
]

export function runsMissingPack(deploymentId: string | undefined): boolean {
  return (
    deploymentId !== undefined &&
    DEPLOYMENTS_WITH_THE_PACK.includes(deploymentId)
  )
}

export const NO_DEPLOYMENTS: WorkspaceDeploymentList = {
  builds_visible: true,
  items: []
}

export function listingOf(
  items: WorkspaceDeployment[],
  pickedDeploymentId?: string
): WorkspaceDeploymentList {
  return pickedDeploymentId
    ? {
        builds_visible: true,
        items,
        picked_deployment_id: pickedDeploymentId,
        pick_source: 'browser'
      }
    : { builds_visible: true, items }
}

export function compatibilityFor(
  request: DeploymentCompatibilityRequest,
  deployments: WorkspaceDeployment[]
): DeploymentCompatibility {
  const packNodeTypes = request.node_types.filter((type) =>
    MISSING_PACK_NODE_TYPES.includes(type)
  )
  return {
    cloud: { missing_node_types: packNodeTypes },
    deployments: deployments.map(({ deployment_id }) => ({
      deployment_id,
      missing_node_types: runsMissingPack(deployment_id) ? [] : packNodeTypes,
      unknown: false
    }))
  }
}
