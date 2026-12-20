import { safeSessionStorage } from '@/base/storage/safeStorage'
import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { takeLeavePromptSkip } from '@/platform/workflow/management/leavePrompt'
import type { ReloadProjectSelection } from '@/platform/workspace/deploymentSwitchProject'
import { writeDeploymentSwitchProject } from '@/platform/workspace/deploymentSwitchProject'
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
      signal: controller.signal,
    })
  }
}

export function prepareDeploymentSwitchReload(
  project: ReloadProjectSelection | null = currentReloadProjectSelection(),
): boolean {
  if (writeDeploymentSwitchProject(project) === 'ok') return true
  forgetSwitchLanding()
  takeLeavePromptSkip()
  useToast().error(t('deploymentSwitcher.failedToSwitch'), {
    duration: 8000,
  })
  return false
}

export function reloadPreparedDeploymentSwitch(onStay: () => void): void {
  markSwitchLanding()
  onNextInteraction(() => {
    forgetSwitchLanding()
    onStay()
  })
  window.location.reload()
}

export function reloadForDeploymentSwitch(
  onStay: () => void,
  project: ReloadProjectSelection | null = currentReloadProjectSelection(),
): void {
  if (!prepareDeploymentSwitchReload(project)) {
    onStay()
    return
  }
  reloadPreparedDeploymentSwitch(onStay)
}

export function takeDeploymentSwitchLanding(): boolean {
  const landed = safeSessionStorage.getItem(SWITCH_LANDING_KEY) !== null
  return safeSessionStorage.remove(SWITCH_LANDING_KEY).ok && landed
}
