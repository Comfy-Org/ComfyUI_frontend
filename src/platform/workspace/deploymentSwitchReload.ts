import { safeSessionStorage } from '@/base/storage/safeStorage'

const SWITCH_LANDING_KEY = 'Comfy.DeploymentSwitch.Reloading'
const SWITCH_PROJECT_KEY = 'Comfy.DeploymentSwitch.Project'

export interface ReloadProjectSelection {
  workspaceId: string
  projectId: string
}

function forgetSwitchLanding() {
  safeSessionStorage.removeItem(SWITCH_LANDING_KEY)
}

function markSwitchLanding() {
  safeSessionStorage.setItem(SWITCH_LANDING_KEY, '1')
}

function forgetSwitchProject() {
  safeSessionStorage.removeItem(SWITCH_PROJECT_KEY)
}

function markSwitchProject(selection?: ReloadProjectSelection | null) {
  if (!selection) {
    forgetSwitchProject()
    return
  }
  safeSessionStorage.setItem(SWITCH_PROJECT_KEY, JSON.stringify(selection))
}

let stayWatch = new AbortController()

function onNextInteraction(callback: () => void) {
  stayWatch.abort()
  const controller = new AbortController()
  stayWatch = controller
  const run = () => {
    controller.abort()
    callback()
  }
  for (const type of ['pointerdown', 'keydown']) {
    window.addEventListener(type, run, {
      capture: true,
      signal: controller.signal
    })
  }
}

/** Reloads for a switch; `onStay` runs on the next interaction if it stays. */
export function reloadForDeploymentSwitch(
  onStay: () => void,
  project?: ReloadProjectSelection | null
): void {
  markSwitchLanding()
  markSwitchProject(project)
  onNextInteraction(() => {
    forgetSwitchLanding()
    forgetSwitchProject()
    onStay()
  })
  window.location.reload()
}

/** True once, on the first boot after a deployment switch reloaded this tab. */
export function takeDeploymentSwitchLanding(): boolean {
  const landed = safeSessionStorage.getItem(SWITCH_LANDING_KEY) !== null
  return safeSessionStorage.remove(SWITCH_LANDING_KEY).ok && landed
}

/** True when a non-default project selection is waiting to be restored after a switch reload. */
export function hasPendingDeploymentSwitchProject(): boolean {
  return safeSessionStorage.getItem(SWITCH_PROJECT_KEY) !== null
}

/** Reads and clears the project selection saved before a deployment-switch reload. */
export function takeDeploymentSwitchProject(): ReloadProjectSelection | null {
  const raw = safeSessionStorage.getItem(SWITCH_PROJECT_KEY)
  safeSessionStorage.removeItem(SWITCH_PROJECT_KEY)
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
