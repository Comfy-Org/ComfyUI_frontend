import type { StorageWriteOutcome } from '@/base/storage/safeStorage'
import { safeSessionStorage } from '@/base/storage/safeStorage'

const SWITCH_PROJECT_KEY = 'Comfy.DeploymentSwitch.Project'

export interface ReloadProjectSelection {
  workspaceId: string
  projectId: string
  token?: string
}

export function forgetDeploymentSwitchProject(): void {
  safeSessionStorage.removeItem(SWITCH_PROJECT_KEY)
}

export function writeDeploymentSwitchProject(
  selection?: ReloadProjectSelection | null,
): StorageWriteOutcome['result'] {
  if (!selection) {
    forgetDeploymentSwitchProject()
    return 'ok'
  }
  if (!safeSessionStorage.isPersistent) return 'failed'
  return safeSessionStorage.setItem(
    SWITCH_PROJECT_KEY,
    JSON.stringify(selection),
  )
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function parseReloadProjectSelection(
  raw: string | null,
): ReloadProjectSelection | null {
  if (raw === null) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const record = parsed as Record<string, unknown>
    const workspaceId = nonEmptyString(record.workspaceId)
    const projectId = nonEmptyString(record.projectId)
    if (!workspaceId || !projectId) return null
    const token = nonEmptyString(record.token)
    return token
      ? { workspaceId, projectId, token }
      : { workspaceId, projectId }
  } catch {
    return null
  }
}

export function hasPendingDeploymentSwitchProject(): boolean {
  return safeSessionStorage.getItem(SWITCH_PROJECT_KEY) !== null
}

export function peekDeploymentSwitchProject(): ReloadProjectSelection | null {
  return parseReloadProjectSelection(
    safeSessionStorage.getItem(SWITCH_PROJECT_KEY),
  )
}

export function takeDeploymentSwitchProject(): ReloadProjectSelection | null {
  const raw = safeSessionStorage.getItem(SWITCH_PROJECT_KEY)
  safeSessionStorage.removeItem(SWITCH_PROJECT_KEY)
  return parseReloadProjectSelection(raw)
}
