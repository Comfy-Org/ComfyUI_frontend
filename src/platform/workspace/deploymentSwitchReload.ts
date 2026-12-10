import { safeSessionStorage } from '@/base/storage/safeStorage'
import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { takeLeavePromptSkip } from '@/platform/workflow/management/leavePrompt'
import type { ReloadProjectSelection } from '@/platform/workspace/deploymentSwitchProject'
import {
  forgetDeploymentSwitchProject,
  writeDeploymentSwitchProject
} from '@/platform/workspace/deploymentSwitchProject'
import { currentReloadProjectSelection } from '@/platform/workspace/projects/reloadProjectSelection'

const SWITCH_LANDING_KEY = 'Comfy.DeploymentSwitch.Reloading'

function forgetSwitchLanding() {
  safeSessionStorage.removeItem(SWITCH_LANDING_KEY)
}

function markSwitchLanding() {
  safeSessionStorage.setItem(SWITCH_LANDING_KEY, '1')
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

/** Persists the active non-default project selection before a switch request; returns false and shows a toast on failure. */
export function prepareDeploymentSwitchReload(
  project: ReloadProjectSelection | null = currentReloadProjectSelection()
): boolean {
  if (writeDeploymentSwitchProject(project) === 'ok') return true
  forgetSwitchLanding()
  takeLeavePromptSkip()
  useToast().error(t('deploymentSwitcher.failedToSwitch'), {
    duration: 8000
  })
  return false
}

/** Reloads for a switch; `onStay` runs on the next interaction if it stays. */
export function reloadForDeploymentSwitch(
  onStay: () => void,
  project: ReloadProjectSelection | null = currentReloadProjectSelection()
): void {
  if (!prepareDeploymentSwitchReload(project)) {
    onStay()
    return
  }
  markSwitchLanding()
  onNextInteraction(() => {
    forgetSwitchLanding()
    forgetDeploymentSwitchProject()
    onStay()
  })
  window.location.reload()
}

/** True once, on the first boot after a deployment switch reloaded this tab. */
export function takeDeploymentSwitchLanding(): boolean {
  const landed = safeSessionStorage.getItem(SWITCH_LANDING_KEY) !== null
  return safeSessionStorage.remove(SWITCH_LANDING_KEY).ok && landed
}
