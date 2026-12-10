import type { StorageWriteOutcome } from '@/base/storage/safeStorage'
import { safeSessionStorage } from '@/base/storage/safeStorage'

const SWITCH_PROJECT_KEY = 'Comfy.DeploymentSwitch.Project'

export interface ReloadProjectSelection {
  workspaceId: string
  projectId: string
}

export function forgetDeploymentSwitchProject(): void {
  safeSessionStorage.removeItem(SWITCH_PROJECT_KEY)
}

export function writeDeploymentSwitchProject(
  selection?: ReloadProjectSelection | null
): StorageWriteOutcome['result'] {
  if (!selection) {
    forgetDeploymentSwitchProject()
    return 'ok'
  }
  return safeSessionStorage.setItem(
    SWITCH_PROJECT_KEY,
    JSON.stringify(selection)
  )
}

function parseReloadProjectSelection(
  raw: string | null
): ReloadProjectSelection | null {
  if (raw === null) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'workspaceId' in parsed &&
      'projectId' in parsed &&
      typeof parsed.workspaceId === 'string' &&
      typeof parsed.projectId === 'string' &&
      parsed.workspaceId.length > 0 &&
      parsed.projectId.length > 0
    ) {
      return { workspaceId: parsed.workspaceId, projectId: parsed.projectId }
    }
    return null
  } catch {
    return null
  }
}

/** True when a non-default project selection is waiting to be restored after a switch reload. */
export function hasPendingDeploymentSwitchProject(): boolean {
  return safeSessionStorage.getItem(SWITCH_PROJECT_KEY) !== null
}

/** Reads the saved reload project selection without clearing it. */
export function peekDeploymentSwitchProject(): ReloadProjectSelection | null {
  return parseReloadProjectSelection(
    safeSessionStorage.getItem(SWITCH_PROJECT_KEY)
  )
}

/** Reads and clears the project selection saved before a deployment-switch reload. */
export function takeDeploymentSwitchProject(): ReloadProjectSelection | null {
  const raw = safeSessionStorage.getItem(SWITCH_PROJECT_KEY)
  safeSessionStorage.removeItem(SWITCH_PROJECT_KEY)
  return parseReloadProjectSelection(raw)
}
