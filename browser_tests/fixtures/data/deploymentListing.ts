import type {
  DeploymentCompatibility,
  DeploymentStartPaymentRequired,
  SpendBudgetDetail,
  WorkspaceDeployment,
  WorkspaceDeploymentList,
} from '@comfyorg/ingest-types'

const LEGACY_BROWSER_DEPLOYMENT: WorkspaceDeployment = {
  deployment_id: 'dep-legacy-browser',
  deployment_name: 'production',
  release_id: 'release-legacy-browser',
  build_id: 'build-legacy-browser',
  build_name: 'Legacy Browser Studio',
  release_version: 1,
  status: 'ready',
  can_start: false,
  created_at: '2026-10-01T00:00:00Z',
}

export const DEPLOYMENT_LISTING: WorkspaceDeploymentList = {
  builds_visible: true,
  pick_required: false,
  picked_deployment_id: 'dep-legacy-browser',
  pick_source: 'browser',
  items: [LEGACY_BROWSER_DEPLOYMENT],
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
      created_at: '2026-10-02T00:00:00Z',
    },
    LEGACY_BROWSER_DEPLOYMENT,
  ],
}

const CLOUD_MISSING_A_NODE: DeploymentCompatibility['cloud'] = {
  missing_node_types: ['KSampler'],
}

export const JUST_READY_UNKNOWN: DeploymentCompatibility = {
  cloud: CLOUD_MISSING_A_NODE,
  deployments: [
    {
      deployment_id: JUST_READY_DEPLOYMENT_ID,
      missing_node_types: [],
      unknown: true,
    },
    {
      deployment_id: 'dep-legacy-browser',
      missing_node_types: [],
      unknown: false,
    },
  ],
}

export const JUST_READY_COMPATIBLE: DeploymentCompatibility = {
  cloud: CLOUD_MISSING_A_NODE,
  deployments: [
    {
      deployment_id: JUST_READY_DEPLOYMENT_ID,
      missing_node_types: [],
      unknown: false,
    },
    {
      deployment_id: 'dep-legacy-browser',
      missing_node_types: [],
      unknown: false,
    },
  ],
}

export const STOPPED_BUILD_DEPLOYMENT_ID = 'dep-stopped-build'

export const STOPPED_BUILD_LISTING: WorkspaceDeploymentList = {
  builds_visible: true,
  pick_required: false,
  pick_source: 'browser',
  items: [
    {
      deployment_id: STOPPED_BUILD_DEPLOYMENT_ID,
      deployment_name: 'production',
      release_id: 'release-stopped-build',
      build_id: 'build-stopped-build',
      build_name: 'Stopped Pack Studio',
      release_version: 1,
      status: 'stopped',
      can_start: true,
      created_at: '2026-10-03T00:00:00Z',
    },
  ],
}

export const STOPPED_BUILD_RUNS_THE_PACK: DeploymentCompatibility = {
  cloud: {
    missing_node_types: [
      'TEST_MISSING_PACK_NODE_A',
      'TEST_MISSING_PACK_NODE_B',
    ],
  },
  deployments: [
    {
      deployment_id: STOPPED_BUILD_DEPLOYMENT_ID,
      missing_node_types: [],
      unknown: false,
    },
  ],
}

const DEPLOYMENT_BUDGET_MEMBER_VIEW: SpendBudgetDetail = {
  scope_kind: 'deployment',
  resets_at: '2027-01-15T12:00:00Z',
  set_by: 'user-owner',
}

const DEPLOYMENT_BUDGET_OWNER_VIEW: SpendBudgetDetail = {
  ...DEPLOYMENT_BUDGET_MEMBER_VIEW,
  limit_credits: 2,
  spent_credits: 86,
}

export const MEMBER_DEPLOYMENT_BUDGET_START_REFUSAL: DeploymentStartPaymentRequired =
  {
    code: 'PAYMENT_REQUIRED',
    message: "This deployment's budget has been reached.",
    error_type: 'budget_exceeded',
    denied_reason: 'deployment_cap_exceeded',
    error: {
      message: "This deployment's budget has been reached.",
      type: 'PAYMENT_REQUIRED',
      reason: 'budget_exceeded',
    },
    budget: DEPLOYMENT_BUDGET_MEMBER_VIEW,
  }

export const OWNER_DEPLOYMENT_BUDGET_START_REFUSAL: DeploymentStartPaymentRequired =
  {
    ...MEMBER_DEPLOYMENT_BUDGET_START_REFUSAL,
    budget: DEPLOYMENT_BUDGET_OWNER_VIEW,
    blocking_budgets: [DEPLOYMENT_BUDGET_OWNER_VIEW],
  }
