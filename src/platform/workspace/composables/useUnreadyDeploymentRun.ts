import { promiseTimeout } from '@vueuse/core'
import { computed, shallowRef, watch } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAppMode } from '@/composables/useAppMode'
import { t } from '@/i18n'
import { deploymentStatusTone } from '@/platform/workspace/composables/useDeploymentLabels'
import { useDeploymentSwitcherOffered } from '@/platform/workspace/composables/useDeploymentSwitcherOffered'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'

/** Why the picked deployment cannot take a Run. */
export type UnreadyDeploymentReason =
  | 'stopped'
  | 'starting'
  | 'failed'
  | 'notReady'
  | 'noPick'
  | 'noTargets'
  | 'noTargetsCanAdd'

export const UNREADY_DEPLOYMENT_TOOLTIP_KEYS: Record<
  UnreadyDeploymentReason,
  string
> = {
  stopped: 'deploymentSwitcher.runBlocked.stopped',
  starting: 'deploymentSwitcher.runBlocked.starting',
  failed: 'deploymentSwitcher.runBlocked.failed',
  notReady: 'deploymentSwitcher.runBlocked.notReady',
  noPick: 'deploymentSwitcher.runBlocked.noPick',
  noTargets: 'deploymentSwitcher.runBlocked.noTargets',
  noTargetsCanAdd: 'deploymentSwitcher.runBlocked.noTargetsCanAdd',
}

function reasonFor(status: string): UnreadyDeploymentReason | null {
  const tone = deploymentStatusTone(status)
  if (tone === 'ready') return null
  if (tone === 'failed') return 'failed'
  if (tone === 'pending') return 'starting'
  return status === 'stopped' ? 'stopped' : 'notReady'
}

const READINESS_RECHECK_LIMIT_MS = 3000

let pendingRecheck: Promise<void> | undefined

function recheckListingOnce(): Promise<void> {
  pendingRecheck = Promise.race([
    useDeploymentPickStore().load(),
    promiseTimeout(READINESS_RECHECK_LIMIT_MS),
  ]).finally(() => {
    pendingRecheck = undefined
  })
  return pendingRecheck
}

/** Whether Run would reach a deployment that is not ready while the Run on menu is on screen to open instead. */
export function useUnreadyDeploymentRun() {
  const isSwitcherOffered = useDeploymentSwitcherOffered()
  const { isAppMode } = useAppMode()
  const { can } = useProjectPermissions()

  const isSwitcherMounted = computed(
    () =>
      isSwitcherOffered.value &&
      !isAppMode.value &&
      useDeploymentPickStore().switcherMounts > 0,
  )

  const isSwitcherOnScreen = computed(
    () =>
      isSwitcherMounted.value &&
      (!useProjectsStore().available || useDeploymentPickStore().isVisible),
  )

  const unreadyReason = computed<UnreadyDeploymentReason | null>(() => {
    const store = useDeploymentPickStore()
    if (useProjectsStore().available && isSwitcherOffered.value) {
      if (store.awaitingProjectListing) return 'noPick'
      if (store.noPickReason === 'noTargets') {
        return can('project.deployments', 'write')
          ? 'noTargetsCanAdd'
          : 'noTargets'
      }
      if (store.noPickReason !== null) return 'noPick'
    }
    if (!isSwitcherOnScreen.value) return null
    const picked = store.pickedDeployment
    return picked === null ? null : reasonFor(picked.status)
  })

  function isRunBlocked(): boolean {
    return unreadyReason.value !== null
  }

  function surfaceBlockedRun(reason: UnreadyDeploymentReason): void {
    if (isSwitcherOnScreen.value) {
      useDeploymentPickStore().requestSwitcherOpen()
      return
    }
    useToast().warning(t(UNREADY_DEPLOYMENT_TOOLTIP_KEYS[reason]), {
      duration: 5000,
    })
  }

  function shouldRecheckRun(startedOnScreen: boolean): boolean {
    if (startedOnScreen) return true
    return useProjectsStore().available && isRunBlocked()
  }

  function watchRunInterrupted(
    startedOnScreen: boolean,
    runStillStands: () => boolean,
    onInterrupted: () => void,
  ) {
    const watchOnScreen = () => isSwitcherOnScreen.value && runStillStands()
    return watch(
      startedOnScreen ? watchOnScreen : runStillStands,
      onInterrupted,
      { flush: 'sync', once: true },
    )
  }

  /**
   * Opens the Run on menu in place of a Run the deployment would refuse; false when Run may go ahead.
   * The listing is read again first. A Run made during that read, or one that no longer stands after it, is dropped.
   */
  async function openSwitcherInsteadOfRun(
    runStillStands: () => boolean,
  ): Promise<boolean> {
    const startedOnScreen = isSwitcherOnScreen.value
    if (!shouldRecheckRun(startedOnScreen)) return false
    if (pendingRecheck) return true
    if (!isRunBlocked()) return false
    const changedMeanwhile = shallowRef(false)
    const stopWatchingRun = watchRunInterrupted(
      startedOnScreen,
      runStillStands,
      () => {
        changedMeanwhile.value = true
      },
    )
    await recheckListingOnce().finally(stopWatchingRun)
    if (changedMeanwhile.value || !runStillStands()) return true
    const reason = unreadyReason.value
    if (reason === null) return false
    surfaceBlockedRun(reason)
    return true
  }

  return { isSwitcherOnScreen, unreadyReason, openSwitcherInsteadOfRun }
}
