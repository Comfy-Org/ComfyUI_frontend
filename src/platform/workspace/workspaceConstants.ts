export const WORKSPACE_STORAGE_KEYS = {
  // sessionStorage keys (cleared on browser close)
  CURRENT_WORKSPACE: 'Comfy.Workspace.Current',
  TOKEN: 'Comfy.Workspace.Token',
  EXPIRES_AT: 'Comfy.Workspace.ExpiresAt',
  OWNER_UID: 'Comfy.Workspace.OwnerUid',
  SWITCH_TARGET_ID: 'Comfy.Workspace.SwitchTargetId',
  DEPLOYMENT_LINK_SWITCH: 'Comfy.Workspace.DeploymentLinkSwitch',
  // localStorage key (persists across browser sessions)
  LAST_WORKSPACE_ID: 'Comfy.Workspace.LastWorkspaceId',
  DEPLOYMENT_HINT_PREFIX: 'Comfy.Workspace.DeploymentHint.',
  UNCONFIRMED_CLOUD_HINT_PREFIX: 'Comfy.Workspace.UnconfirmedCloudHint.',
} as const

export const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000

export const MAX_TIMER_DELAY_MS = 2 ** 31 - 1

export const MAX_SCHEDULED_REFRESH_RETRIES = 3

export const OPEN_CLOUD_PARAM = 'workspace_open'
export const OPEN_CLOUD_SWITCH_TARGET_PARAM = 'workspace_open_target'
export const OPEN_CLOUD_SWITCH_STARTED = 'switching'
