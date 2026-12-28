import { until } from '@vueuse/core'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { useBootDeploymentFullLabel } from '@/platform/workspace/composables/useDeploymentLabels'
import { takeDeploymentSwitchLanding } from '@/platform/workspace/deploymentSwitchReload'
import { takeReleaseKeptForReload } from '@/platform/workspace/loadedRelease'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'

/** Starts the boot listing; toasts a gone pick once, or where a switch landed. */
export async function useDeploymentPickAtBoot(): Promise<void> {
  const landedFromSwitch = takeDeploymentSwitchLanding()
  takeReleaseKeptForReload()
  const store = useDeploymentPickStore()
  await store.loadOnce()
  if (store.goneDeployment === 'pick') {
    if (store.isNonDefaultProject) return
    useToast().warning(t('deploymentSwitcher.pickGone'), {
      description: t('deploymentSwitcher.pickGoneDetail'),
      duration: 10000,
    })
    void store.forgetGonePick()
    return
  }
  if (landedFromSwitch) {
    void until(useBootDeploymentFullLabel()).not.toBeUndefined().then(sayLanded)
  }
}

function sayLanded(deployment: string) {
  useToast().success(
    t('deploymentSwitcher.landed', { deployment }, { escapeParameter: false }),
    { duration: 5000 },
  )
}
